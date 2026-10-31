import { describe, expect, it } from "vitest";
import type { WindowState } from "../core/model/types";
import { Keys, PROVISIONAL_MS } from "../core/model/types";
import { buildPlaceholderUrl } from "../core/ops/url";
import { BgKeys, type RecoveryHint } from "./keys";
import { type Harness, seedWorkspace, setup, stored } from "./testing/harness";

const hint = (h: Harness) => stored<RecoveryHint>(h.fake, BgKeys.recoveryHint);
const latestGen = (h: Harness) => stored<number[]>(h.fake, Keys.sessionsIndex)?.at(-1) as number;

/** Browser restart where only tabs passing `keep` come back (partial session restore). */
async function partialRestart(h: Harness, keep: (url: string) => boolean): Promise<void> {
  h.svc.stop();
  h.fake.restartBrowser({ keepTabs: (t) => keep(t.url) });
  await h.restart(); // fresh worker over the restarted browser (session already cleared)
}

const TWO_WINDOWS = [
  ["https://a.example/", "https://b.example/"],
  ["https://c.example/", "https://d.example/"],
];

describe("recovery:hint", () => {
  it("is written when a window of the latest generation did not come back", async () => {
    const h = await setup({ windows: TWO_WINDOWS });
    const gen = latestGen(h);
    await partialRestart(h, (u) => !/[cd]\.example/.test(u));
    expect(hint(h)).toEqual({ generation: gen, unmatchedWindows: 1, at: h.fake.clock });
  });

  it("is removed when every window matched after a restart", async () => {
    const h = await setup({ windows: TWO_WINDOWS });
    h.fake.local.set(BgKeys.recoveryHint, { generation: 1, unmatchedWindows: 1, at: 1 });
    await h.restart({ browser: true });
    expect(hint(h)).toBeUndefined();
  });

  it("ignores lost windows that only had blank tabs, and worker-only restarts", async () => {
    const h = await setup({ windows: [["https://a.example/"], ["chrome://newtab/"]] });
    await partialRestart(h, (u) => u !== "chrome://newtab/");
    expect(hint(h)).toBeUndefined();

    const h2 = await setup({ windows: TWO_WINDOWS });
    const stale = { generation: 1, unmatchedWindows: 2, at: 5 };
    h2.fake.local.set(BgKeys.recoveryHint, stale);
    await h2.restart(); // worker restart: epoch kept, nothing re-checked
    expect(hint(h2)).toEqual(stale);
  });

  it("recovery.dismissHint and session.restore remove it", async () => {
    const h = await setup({ windows: TWO_WINDOWS });
    const gen = latestGen(h);
    await partialRestart(h, (u) => !/[cd]\.example/.test(u));
    expect(hint(h)).toBeDefined();
    expect(await h.ok("recovery.dismissHint", {})).toBeNull();
    expect(hint(h)).toBeUndefined();
    expect(await h.ok("recovery.dismissHint", {})).toBeNull(); // idempotent

    h.fake.local.set(BgKeys.recoveryHint, { generation: gen, unmatchedWindows: 1, at: 1 });
    await h.ok("session.restore", { generation: gen });
    expect(hint(h)).toBeUndefined();
  });

  it("is removed when its generation leaves the ring", async () => {
    const h = await setup({ windows: TWO_WINDOWS });
    const gen = latestGen(h);
    await partialRestart(h, (u) => !/[cd]\.example/.test(u));
    expect(hint(h)?.generation).toBe(gen);
    const index = () => stored<number[]>(h.fake, Keys.sessionsIndex) ?? [];
    // c/d stay missing: later generations keep the hint until its generation is evicted
    while (index().length < 10) await h.svc.sessionGuard.take({ force: true }); // ring is full
    expect(index()[0]).toBe(gen);
    expect(hint(h)).toBeDefined();
    await h.svc.sessionGuard.take({ force: true });
    expect(index()).not.toContain(gen);
    expect(hint(h)).toBeUndefined();
  });

  it("a later generation clears it once its windows are back (delayed session restore)", async () => {
    const h = await setup({ windows: TWO_WINDOWS });
    await partialRestart(h, (u) => !/[cd]\.example/.test(u));
    expect(hint(h)).toBeDefined();
    await h.svc.sessionGuard.take({ force: true }); // still missing: kept
    expect(hint(h)).toBeDefined();
    h.fake.addWindow(["https://c.example/", "https://d.example/"], { emit: false });
    expect(await h.svc.sessionGuard.take()).not.toBeNull();
    expect(hint(h)).toBeUndefined();
  });

  it("one survivor does not satisfy two lost windows with the same URLs", async () => {
    const same = ["https://a.example/", "https://b.example/"];
    const h = await setup({ windows: [same, same, ["https://z.example/"]] });
    const gen = latestGen(h);
    const seen = new Set<string>();
    // z comes back, and a/b come back in one window only (each URL kept the first time)
    await partialRestart(h, (u) => {
      if (seen.has(u)) return false;
      seen.add(u);
      return true;
    });
    expect(hint(h)).toMatchObject({ generation: gen, unmatchedWindows: 1 });
  });

  it("the startup snapshot never clears it; the next one does", async () => {
    const h = await setup({ windows: TWO_WINDOWS });
    await partialRestart(h, (u) => !/[cd]\.example/.test(u));
    const before = latestGen(h);
    h.fake.addWindow(["https://c.example/", "https://d.example/"], { emit: false });
    await h.restart(); // worker restart: init's snapshot sees every window back
    expect(latestGen(h)).toBeGreaterThan(before); // a startup generation was written
    expect(hint(h)).toBeDefined();
    await h.svc.sessionGuard.take({ force: true });
    expect(hint(h)).toBeUndefined();
  });
});

describe("tentative matches and the recovery banner (provisional)", () => {
  const ph = (h: Harness, i: number) =>
    buildPlaceholderUrl(h.placeholderBase, {
      u: `https://a.example/${i}`,
      t: `T${i}`,
      w: "A",
      s: `A-t${i}`,
    });
  const state = (h: Harness, w: number) => stored<WindowState>(h.fake, Keys.window(w));

  it("a placeholder-hint match is verifying, without the banner, also after a browser restart", async () => {
    const h = await setup({
      before: (f) => {
        seedWorkspace(f, "A", ["https://a.example/0", "https://a.example/1"]);
        f.addWindow([
          buildPlaceholderUrl(`chrome-extension://${f.extensionId}/suspended.html`, {
            u: "https://a.example/0",
            t: "T0",
            w: "A",
            s: "A-t0",
          }),
          buildPlaceholderUrl(`chrome-extension://${f.extensionId}/suspended.html`, {
            u: "https://a.example/1",
            t: "T1",
            w: "A",
            s: "A-t1",
          }),
        ]);
      },
    });
    const [w] = h.fake.windowIds() as [number];
    expect(h.fake.tabsOf(w)[0]?.url).toBe(ph(h, 0));
    expect(state(h, w)).toMatchObject({ activeWorkspaceId: "A", verifying: true });
    expect(state(h, w)?.provisional).toBeUndefined();
    await h.restart({ browser: true });
    const [w2] = h.fake.windowIds() as [number];
    expect(w2).not.toBe(w);
    expect(state(h, w2)).toMatchObject({ activeWorkspaceId: "A", verifying: true });
    expect(state(h, w2)?.provisional).toBeUndefined();
  });

  it("a similarity match of a new window id is provisional; an extension update (same ids) is not", async () => {
    const h = await setup({
      windows: [["https://a.example/0", "https://a.example/1"]],
      before: (f) => seedWorkspace(f, "A", ["https://a.example/0", "https://a.example/1"]),
    });
    const [w] = h.fake.windowIds() as [number];
    expect(state(h, w)).toMatchObject({ activeWorkspaceId: "A", provisional: true });
    // end the tentative period, then an extension update: session cleared, window ids kept
    h.fake.advance(PROVISIONAL_MS);
    await h.svc.tracker.flush(w);
    expect(state(h, w)).toEqual({ activeWorkspaceId: "A", sessionEpoch: h.svc.ctx.epoch });
    h.fake.session.clear();
    await h.restart();
    expect(state(h, w)).toMatchObject({ activeWorkspaceId: "A", verifying: true });
    expect(state(h, w)?.provisional).toBeUndefined();
  });
});
