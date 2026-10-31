import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Meta,
  PomodoroState,
  SwitchOp,
  Trash,
  WindowState,
  WorkspaceMeta,
  WorkspaceTabs,
} from "../core/model/types";
import { Keys } from "../core/model/types";
import type { CommandType } from "../messaging/commands";
import { PayloadSchemas } from "../messaging/schemas";
import { badgeText } from "./badge";
import { mergeOrder, recordLanes } from "./handlers";
import { BgKeys } from "./keys";
import { PANEL_SETTLE_MS } from "./services";
import { seedWorkspace, settle, setup, stored } from "./testing/harness";

const todo = (id: string) => ({ id, text: id, done: false, order: 0, createdAt: 1 });

describe("command registration", () => {
  it("registers every command in the contract", async () => {
    const h = await setup();
    const all = Object.keys(PayloadSchemas) as CommandType[];
    for (const t of all) expect(h.svc.router.has(t)).toBe(true);
    expect(h.svc.router.registered().sort()).toEqual([...all].sort());
  });
});

describe("record commands", () => {
  it("todo.set / note.set / quicklink.set with expectedRev conflicts", async () => {
    const h = await setup({ before: (f) => seedWorkspace(f, "A", []) });
    expect(await h.ok("todo.set", { scope: "global", items: [todo("a")] })).toEqual({ rev: 1 });
    expect(await h.rpc("todo.set", { scope: "global", items: [], expectedRev: 0 })).toMatchObject({
      code: "conflict",
      retryable: true,
    });
    expect(await h.ok("todo.set", { scope: "A", items: [todo("b")], expectedRev: 0 })).toEqual({
      rev: 1,
    });
    expect(await h.rpc("todo.set", { scope: "missing", items: [] })).toMatchObject({
      code: "not_found",
    });

    const note = await h.ok("note.set", { scope: "global", content: "hi" });
    expect(note).toMatchObject({ content: "hi", rev: 1 });
    expect(
      await h.rpc("note.set", { scope: "global", content: "x", expectedRev: 5 }),
    ).toMatchObject({
      code: "conflict",
    });

    expect(
      await h.rpc("quicklink.set", {
        items: [{ id: "q", url: "javascript:alert(1)", title: "", order: 0 }],
      }),
    ).toMatchObject({ code: "invalid" });
    expect(
      await h.ok("quicklink.set", {
        items: [{ id: "q", url: "https://q.example/", title: "Q", order: 0 }],
      }),
    ).toEqual({ rev: 1 });
  });

  it("settings.update merges sections and validates the result", async () => {
    const h = await setup();
    const s = await h.ok("settings.update", { patch: { suspend: { afterMinutes: 45 } as never } });
    expect(s.suspend).toEqual({ enabled: false, afterMinutes: 45, whitelist: [] });
    expect(s.rev).toBe(1);
    expect(await h.rpc("settings.update", { patch: { restoreLimit: -1 } })).toMatchObject({
      code: "invalid",
    });
    expect(await h.rpc("settings.update", { patch: { bogus: 1 } as never })).toMatchObject({
      code: "invalid",
    });
    const many = Array.from({ length: 201 }, (_, i) => `h${i}.example`);
    const over = await h.rpc("settings.update", {
      patch: { suspend: { whitelist: many } as never },
    });
    expect(over).toMatchObject({ ok: false, code: "invalid" });
    expect(over.ok ? "" : over.message).toMatch(/whitelist/);
    const long = await h.rpc("settings.update", {
      patch: { suspend: { whitelist: ["a".repeat(254)] } as never },
    });
    expect(long).toMatchObject({ ok: false, code: "invalid" });
    expect(long.ok ? "" : long.message).toMatch(/whitelist/);
    expect(
      await h.rpc("settings.update", { patch: { theme: "dark" }, expectedRev: 0 }),
    ).toMatchObject({
      code: "conflict",
    });
  });

  it("workspace.update renames (Unsorted becomes named), reorder validates", async () => {
    const h = await setup({
      before: (f) => {
        seedWorkspace(f, "A", [], { kind: "unsorted" });
        seedWorkspace(f, "B", []);
      },
    });
    const m = await h.ok("workspace.update", {
      id: "A",
      patch: { name: "Work", emoji: "W" },
      expectedRev: 1,
    });
    expect(m).toMatchObject({ name: "Work", kind: "named", emoji: "W", rev: 2 });
    expect(
      await h.rpc("workspace.update", { id: "A", patch: { color: "red" }, expectedRev: 1 }),
    ).toMatchObject({
      code: "conflict",
    });
    const cleared = await h.ok("workspace.update", { id: "A", patch: { emoji: "", color: "red" } });
    expect(cleared.emoji).toBeUndefined();
    expect(cleared.color).toBe("red");
    expect(await h.rpc("workspace.update", { id: "Z", patch: {} })).toMatchObject({
      code: "not_found",
    });
    await h.ok("workspace.reorder", { ids: ["B", "A"] });
    expect(stored(h.fake, Keys.wsIndex)).toEqual(["B", "A"]);
    // a stale list is merged: unknown ids dropped, ids it lacks keep their place
    await h.ok("workspace.reorder", { ids: ["gone", "A", "B"] });
    expect(stored(h.fake, Keys.wsIndex)).toEqual(["A", "B"]);
    await h.ok("workspace.reorder", { ids: ["B"] });
    expect(stored(h.fake, Keys.wsIndex)).toEqual(["A", "B"]);
    expect(await h.rpc("workspace.reorder", { ids: ["B", "B"] })).toMatchObject({
      code: "invalid",
    });
  });

  it("links: add, remove to trash, restore, purge", async () => {
    const h = await setup({ before: (f) => seedWorkspace(f, "A", []) });
    const link = await h.ok("link.add", {
      workspaceId: "A",
      url: "https://l.example/",
      title: "L",
    });
    expect(
      await h.rpc("link.add", { workspaceId: "A", url: "data:text/html,x", title: "" }),
    ).toMatchObject({
      code: "invalid",
    });
    const { trashId } = await h.ok("link.remove", { workspaceId: "A", linkId: link.id });
    expect(stored<WorkspaceMeta>(h.fake, Keys.wsMeta("A"))?.resources).toEqual([]);
    await h.ok("trash.restore", { trashId });
    expect(stored<WorkspaceMeta>(h.fake, Keys.wsMeta("A"))?.resources.map((r) => r.url)).toEqual([
      "https://l.example/",
    ]);
    expect(await h.rpc("link.remove", { workspaceId: "A", linkId: "nope" })).toMatchObject({
      code: "not_found",
    });
    const again = await h.ok("link.remove", { workspaceId: "A", linkId: link.id });
    expect(await h.ok("trash.purge", { trashId: again.trashId })).toBe(1);
    expect(await h.rpc("trash.purge", { trashId: again.trashId })).toMatchObject({
      code: "not_found",
    });
    expect(await h.rpc("trash.restore", { trashId: "x" })).toMatchObject({ code: "not_found" });
  });

  it("link.add is idempotent per URL: the existing link comes back, nothing is written", async () => {
    const h = await setup({ before: (f) => seedWorkspace(f, "A", []) });
    const first = await h.ok("link.add", {
      workspaceId: "A",
      url: "https://l.example/",
      title: "L",
    });
    const meta = stored<WorkspaceMeta>(h.fake, Keys.wsMeta("A"));
    const sets = h.fake.calls.filter((c) => c === "storage.set").length;
    const base = "chrome-extension://fakeextensionid/suspended.html";
    for (const url of [
      "https://l.example",
      `${base}#u=${encodeURIComponent("https://l.example/")}&t=L&w=A&s=1`,
    ]) {
      expect(await h.ok("link.add", { workspaceId: "A", url, title: "Other" })).toEqual(first);
    }
    expect(stored<WorkspaceMeta>(h.fake, Keys.wsMeta("A"))).toEqual(meta); // same rev
    expect(h.fake.calls.filter((c) => c === "storage.set").length).toBe(sets);
    // another URL is still added
    await h.ok("link.add", { workspaceId: "A", url: "https://m.example/", title: "M" });
    expect(stored<WorkspaceMeta>(h.fake, Keys.wsMeta("A"))?.rev).toBe((meta?.rev ?? 0) + 1);
  });

  it("tabs.park of an already saved URL returns the existing link and still closes the tab", async () => {
    const h = await setup({
      windows: [["https://keep.example/", "https://p.example/"]],
      before: (f) => seedWorkspace(f, "A", []),
    });
    const existing = await h.ok("link.add", {
      workspaceId: "A",
      url: "https://p.example/",
      title: "P",
    });
    const rev = stored<WorkspaceMeta>(h.fake, Keys.wsMeta("A"))?.rev;
    const w = h.fake.windowIds()[0] as number;
    const tab = h.fake.tabsOf(w)[1]?.id as number;
    expect(await h.ok("tabs.park", { tabId: tab, workspaceId: "A" })).toEqual(existing);
    expect(h.fake.hasTab(tab)).toBe(false);
    const meta = stored<WorkspaceMeta>(h.fake, Keys.wsMeta("A"));
    expect(meta?.resources).toEqual([existing]);
    expect(meta?.rev).toBe(rev);
  });

  it("trash: purge all, 30-day expiry alarm, restoring a workspace whose id is taken", async () => {
    const h = await setup({ before: (f) => seedWorkspace(f, "A", ["https://a.example/"]) });
    const { trashId } = await h.ok("workspace.delete", { id: "A" });
    seedWorkspace(h.fake, "A", []);
    await h.ok("trash.restore", { trashId });
    const index = stored<string[]>(h.fake, Keys.wsIndex) ?? [];
    expect(index).toHaveLength(2);
    await h.ok("workspace.delete", { id: index[1] as string });
    h.fake.advance(31 * 24 * 60 * 60 * 1000);
    await h.svc.onAlarm("trash-purge");
    expect(stored<Trash>(h.fake, Keys.trash)?.items).toEqual([]);
    await h.ok("workspace.delete", { id: "A" });
    expect(await h.ok("trash.purge", {})).toBe(1);
  });

  it("purging a deleted workspace removes its notes and todos; restore keeps them", async () => {
    const h = await setup({
      before: (f) => {
        seedWorkspace(f, "A", ["https://a.example/"]);
        seedWorkspace(f, "B", ["https://b.example/"]);
      },
    });
    await h.ok("note.set", { scope: "A", content: "secret" });
    await h.ok("todo.set", { scope: "A", items: [todo("a")] });
    await h.ok("note.set", { scope: "B", content: "keep" });
    await h.ok("note.set", { scope: "global", content: "global" });
    // delete -> restore: notes reattach
    const first = await h.ok("workspace.delete", { id: "A" });
    expect(stored(h.fake, Keys.notes("A"))).toBeDefined();
    await h.ok("trash.restore", { trashId: first.trashId });
    expect(stored(h.fake, Keys.wsMeta("A"))).toBeDefined();
    expect(stored(h.fake, Keys.notes("A"))).toMatchObject({ content: "secret" });
    // delete -> purge (Delete forever): gone
    const second = await h.ok("workspace.delete", { id: "A" });
    expect(await h.ok("trash.purge", { trashId: second.trashId })).toBe(1);
    expect(stored(h.fake, Keys.notes("A"))).toBeUndefined();
    expect(stored(h.fake, Keys.todos("A"))).toBeUndefined();
    expect(stored(h.fake, Keys.notes("B"))).toMatchObject({ content: "keep" });
    expect(stored(h.fake, Keys.notes("global"))).toMatchObject({ content: "global" });
  });

  it("a purge keeps the notes of a live workspace with the same id, and of other trash copies", async () => {
    const h = await setup({ before: (f) => seedWorkspace(f, "A", ["https://a.example/"]) });
    await h.ok("note.set", { scope: "A", content: "mine" });
    const one = await h.ok("workspace.delete", { id: "A" });
    seedWorkspace(h.fake, "A", []); // a live workspace took the id back
    await h.ok("trash.purge", { trashId: one.trashId });
    expect(stored(h.fake, Keys.notes("A"))).toMatchObject({ content: "mine" });
    // two trash copies of A: purging one keeps the notes for the other
    const two = await h.ok("workspace.delete", { id: "A" });
    seedWorkspace(h.fake, "A", []);
    const three = await h.ok("workspace.delete", { id: "A" });
    await h.ok("trash.purge", { trashId: two.trashId });
    expect(stored(h.fake, Keys.notes("A"))).toBeDefined();
    await h.ok("trash.purge", { trashId: three.trashId });
    expect(stored(h.fake, Keys.notes("A"))).toBeUndefined();
  });

  it("deleteAll + Empty trash, and the expiry alarm, remove scoped notes and todos", async () => {
    const h = await setup({
      before: (f) => {
        seedWorkspace(f, "A", ["https://a.example/"]);
        seedWorkspace(f, "B", ["https://b.example/"]);
      },
    });
    await h.ok("note.set", { scope: "A", content: "a" });
    await h.ok("todo.set", { scope: "B", items: [todo("b")] });
    await h.ok("workspace.deleteAll", {});
    expect(stored(h.fake, Keys.notes("A"))).toBeDefined();
    await h.ok("trash.purge", {});
    expect(stored(h.fake, Keys.notes("A"))).toBeUndefined();
    expect(stored(h.fake, Keys.todos("B"))).toBeUndefined();

    seedWorkspace(h.fake, "C", ["https://c.example/"]);
    await h.ok("note.set", { scope: "C", content: "c" });
    await h.ok("workspace.delete", { id: "C" });
    h.fake.advance(29 * 24 * 60 * 60 * 1000);
    await h.svc.onAlarm("trash-purge");
    expect(stored(h.fake, Keys.notes("C"))).toBeDefined();
    h.fake.advance(2 * 24 * 60 * 60 * 1000);
    await h.svc.onAlarm("trash-purge");
    expect(stored(h.fake, Keys.notes("C"))).toBeUndefined();
  });

  it("tabs.park saves the tab as a link before closing it", async () => {
    const base = "chrome-extension://fakeextensionid/suspended.html";
    const h = await setup({
      windows: [
        [
          "https://keep.example/",
          `${base}#u=${encodeURIComponent("https://p.example/")}&t=P&w=x&s=y`,
        ],
      ],
      before: (f) => seedWorkspace(f, "A", []),
    });
    const w = h.fake.windowIds()[0] as number;
    const tab = h.fake.tabsOf(w)[1]?.id as number;
    const link = await h.ok("tabs.park", { tabId: tab, workspaceId: "A" });
    expect(link.url).toBe("https://p.example/");
    expect(h.fake.hasTab(tab)).toBe(false);
    expect(await h.rpc("tabs.park", { tabId: 9999, workspaceId: "A" })).toMatchObject({
      code: "not_found",
    });
    const other = h.fake.openTab(w, "chrome-extension://other/x.html");
    expect(await h.rpc("tabs.park", { tabId: other, workspaceId: "A" })).toMatchObject({
      code: "invalid",
    });
  });
});

describe("tabs.moveToWorkspace", () => {
  /** Window 1: two tabs, Unsorted. Workspace "A" seeded (not open anywhere). */
  async function twoTabs(extra: string[] = []) {
    const h = await setup({
      windows: [["https://keep.example/", "https://m.example/", ...extra]],
      before: (f) => seedWorkspace(f, "A", ["https://a.example/"]),
    });
    const w = h.fake.windowIds()[0] as number;
    return Object.assign(h, { w, tab: (i: number) => h.fake.tabsOf(w)[i]?.id as number });
  }

  it("not open in a window: appends the tab to the saved tabs, then closes it", async () => {
    const h = await twoTabs();
    const tab = h.tab(1);
    const before = stored<WorkspaceTabs>(h.fake, Keys.wsTabs("A"));
    expect(await h.ok("tabs.moveToWorkspace", { tabId: tab, workspaceId: "A" })).toEqual({
      moved: "saved",
    });
    const after = stored<WorkspaceTabs>(h.fake, Keys.wsTabs("A"));
    expect(after?.tabs).toHaveLength(2);
    expect(after?.tabs[1]).toMatchObject({ url: "https://m.example/", index: 1 });
    expect(after?.tabs[1]?.group).toBeUndefined();
    expect(after?.tabs[1]?.id).not.toBe(after?.tabs[0]?.id);
    expect(after?.rev).toBe((before?.rev ?? 0) + 1);
    expect(h.fake.hasTab(tab)).toBe(false);
  });

  it("a placeholder tab is saved with its real URL and title", async () => {
    const base = "chrome-extension://fakeextensionid/suspended.html";
    const h = await twoTabs([`${base}#u=${encodeURIComponent("https://p.example/")}&t=P&w=x&s=y`]);
    await h.ok("tabs.moveToWorkspace", { tabId: h.tab(2), workspaceId: "A" });
    const saved = stored<WorkspaceTabs>(h.fake, Keys.wsTabs("A"))?.tabs.at(-1);
    expect(saved).toMatchObject({ url: "https://p.example/", title: "P" });
    expect(saved?.favIconUrl).toBeUndefined();
  });

  it("open in a live window: moves the tab there (it stays open) and the tracker saves both", async () => {
    const h = await setup({
      windows: [["https://keep.example/", "https://m.example/"], ["https://b.example/"]],
    });
    const [w1, w2] = h.fake.windowIds() as [number, number];
    const b = await h.ok("workspace.create", { name: "B", color: "blue", fromWindowId: w2 });
    const tab = h.fake.tabsOf(w1)[1]?.id as number;
    expect(await h.ok("tabs.moveToWorkspace", { tabId: tab, workspaceId: b.id })).toEqual({
      moved: "window",
    });
    expect(h.fake.calls).toContain("tabs.move");
    expect(h.fake.tab(tab)?.windowId).toBe(w2);
    expect(h.fake.urlsOf(w2)).toEqual(["https://b.example/", "https://m.example/"]);
    expect(h.fake.urlsOf(w1)).toEqual(["https://keep.example/"]);
    await settle();
    await h.svc.tracker.flushAll();
    expect(stored<WorkspaceTabs>(h.fake, Keys.wsTabs(b.id))?.tabs.map((t) => t.url)).toEqual([
      "https://b.example/",
      "https://m.example/",
    ]);
    const u = stored<WindowState>(h.fake, Keys.window(w1))?.activeWorkspaceId as string;
    expect(stored<WorkspaceTabs>(h.fake, Keys.wsTabs(u))?.tabs.map((t) => t.url)).toEqual([
      "https://keep.example/",
    ]);
  });

  it("moving a window's only tab: the window closes and the source workspace keeps nothing", async () => {
    const h = await setup({
      windows: [["https://only.example/"], ["https://other.example/"]],
      before: (f) => seedWorkspace(f, "B", ["https://b.example/"]),
    });
    const w1 = h.fake.windowIds()[0] as number;
    const alpha = await h.ok("workspace.create", { name: "Alpha", color: "red", fromWindowId: w1 });
    await settle();
    await h.svc.tracker.flushAll();
    expect(stored<WorkspaceTabs>(h.fake, Keys.wsTabs(alpha.id))?.tabs.map((t) => t.url)).toEqual([
      "https://only.example/",
    ]);
    const tab = h.fake.tabsOf(w1)[0]?.id as number;
    expect(await h.ok("tabs.moveToWorkspace", { tabId: tab, workspaceId: "B" })).toEqual({
      moved: "saved",
    });
    await settle();
    expect(h.fake.windowIds()).not.toContain(w1);
    expect(stored<WorkspaceTabs>(h.fake, Keys.wsTabs("B"))?.tabs.map((t) => t.url)).toEqual([
      "https://b.example/",
      "https://only.example/",
    ]);
    expect(stored<WorkspaceTabs>(h.fake, Keys.wsTabs(alpha.id))?.tabs).toEqual([]);
    // A move is not a close: no recently-closed entry.
    const closed = (stored<Array<{ url: string }>>(h.fake, Keys.recentlyClosed) ?? []).map(
      (c) => c.url,
    );
    expect(closed).not.toContain("https://only.example/");
  });

  it("a retry after a failed close does not save the tab twice", async () => {
    const h = await twoTabs();
    const tab = h.tab(1);
    h.fake.failNext("tabs.remove");
    expect(await h.rpc("tabs.moveToWorkspace", { tabId: tab, workspaceId: "A" })).toMatchObject({
      ok: false,
    });
    expect(h.fake.hasTab(tab)).toBe(true);
    expect(stored<WorkspaceTabs>(h.fake, Keys.wsTabs("A"))?.tabs).toHaveLength(2);
    const rev = stored<WorkspaceTabs>(h.fake, Keys.wsTabs("A"))?.rev;
    expect(await h.ok("tabs.moveToWorkspace", { tabId: tab, workspaceId: "A" })).toEqual({
      moved: "saved",
    });
    expect(h.fake.hasTab(tab)).toBe(false);
    const after = stored<WorkspaceTabs>(h.fake, Keys.wsTabs("A"));
    expect(after?.tabs.map((t) => t.url)).toEqual(["https://a.example/", "https://m.example/"]);
    expect(after?.rev).toBe(rev);
  });

  it("a placeholder of another workspace moved into a live window is re-stamped and kept there", async () => {
    const base = "chrome-extension://fakeextensionid/suspended.html";
    const ph = `${base}#u=${encodeURIComponent("https://p.example/")}&t=P&w=A&s=A-t1`;
    const h = await setup({
      windows: [["https://keep.example/", ph], ["https://b.example/"]],
      before: (f) => seedWorkspace(f, "A", ["https://a.example/", "https://p.example/"]),
    });
    const [w1, w2] = h.fake.windowIds() as [number, number];
    const b = await h.ok("workspace.create", { name: "B", color: "blue", fromWindowId: w2 });
    const tab = h.fake.tabsOf(w1)[1]?.id as number;
    expect(await h.ok("tabs.moveToWorkspace", { tabId: tab, workspaceId: b.id })).toEqual({
      moved: "window",
    });
    expect(h.fake.tab(tab)?.windowId).toBe(w2);
    expect(h.fake.tab(tab)?.url).toContain(`w=${b.id}`);
    await settle();
    await h.svc.tracker.flushAll();
    expect(stored<WorkspaceTabs>(h.fake, Keys.wsTabs(b.id))?.tabs).toEqual([
      expect.objectContaining({ url: "https://b.example/" }),
      expect.objectContaining({ url: "https://p.example/", title: "P" }),
    ]);
  });

  it("refuses pinned tabs, the tab's own workspace, blank and unrestorable addresses", async () => {
    const h = await twoTabs(["chrome://newtab/", "chrome-extension://other/x.html"]);
    const [blank, foreign, plain] = [h.tab(2), h.tab(3), h.tab(1)];
    const pinned = h.fake.openTab(h.w, { url: "https://pin.example/", pinned: true });
    for (const tabId of [pinned, blank, foreign]) {
      expect(await h.rpc("tabs.moveToWorkspace", { tabId, workspaceId: "A" })).toMatchObject({
        code: "invalid",
      });
      expect(h.fake.hasTab(tabId)).toBe(true);
    }
    // the window's own (Unsorted) workspace
    await h.svc.tracker.flush(h.w);
    const own = stored<WindowState>(h.fake, Keys.window(h.w))?.activeWorkspaceId as string;
    expect(await h.rpc("tabs.moveToWorkspace", { tabId: plain, workspaceId: own })).toMatchObject({
      code: "invalid",
    });
    expect(stored<WorkspaceTabs>(h.fake, Keys.wsTabs("A"))?.tabs).toHaveLength(1);
    expect(await h.rpc("tabs.moveToWorkspace", { tabId: 9999, workspaceId: "A" })).toMatchObject({
      code: "not_found",
    });
    expect(
      await h.rpc("tabs.moveToWorkspace", { tabId: plain, workspaceId: "missing" }),
    ).toMatchObject({ code: "not_found" });
  });

  it("answers busy while a switch runs in the tab's window or on the workspace", async () => {
    const h = await twoTabs();
    const tab = h.tab(1);
    h.svc.engine.lockWindow(h.w);
    expect(await h.rpc("tabs.moveToWorkspace", { tabId: tab, workspaceId: "A" })).toMatchObject({
      code: "busy",
    });
    h.svc.engine.unlockWindow(h.w);
    const op: SwitchOp = {
      id: "op1",
      windowId: 777,
      from: null,
      to: "A",
      stage: "opening",
      sessionEpoch: "old",
      outgoingTabIds: [],
      createdTabIds: {},
      incoming: [],
      skipped: [],
      startedAt: 0,
      attempts: 0,
    };
    h.fake.local.set(Keys.opSwitch(777), op);
    expect(await h.rpc("tabs.moveToWorkspace", { tabId: tab, workspaceId: "A" })).toMatchObject({
      code: "busy",
    });
    expect(h.fake.hasTab(tab)).toBe(true);
    expect(stored<WorkspaceTabs>(h.fake, Keys.wsTabs("A"))?.tabs).toHaveLength(1);
  });
});

describe("suspender", () => {
  it("suspendOthers discards eligible tabs; ids are replaced", async () => {
    const h = await setup({
      windows: [
        [
          { url: "https://a.example/", active: true },
          "https://b.example/",
          { url: "https://c.example/", audible: true },
          { url: "https://d.example/", pinned: true },
          "chrome://settings/",
        ],
      ],
    });
    const w = h.fake.windowIds()[0] as number;
    expect(await h.ok("tabs.suspendOthers", { windowId: w })).toBe(1);
    expect(
      h.fake
        .tabsOf(w)
        .filter((t) => t.discarded)
        .map((t) => t.url),
    ).toEqual(["https://b.example/"]);
  });

  it("scan respects the setting and idle time", async () => {
    const h = await setup({
      windows: [
        [{ url: "https://a.example/", active: true }, "https://b.example/", "https://c.example/"],
      ],
    });
    expect(await h.svc.suspender.scan()).toBe(0);
    await h.ok("settings.update", {
      patch: { suspend: { enabled: true, afterMinutes: 30, whitelist: ["c.example"] } },
    });
    expect(await h.svc.suspender.scan()).toBe(0);
    h.fake.advance(31 * 60_000);
    await h.svc.onAlarm("suspend-scan");
    const w = h.fake.windowIds()[0] as number;
    expect(
      h.fake
        .tabsOf(w)
        .filter((t) => t.discarded)
        .map((t) => t.url),
    ).toEqual(["https://b.example/"]);
  });

  it("closeDuplicates keeps the active/most recent copy", async () => {
    const h = await setup({
      windows: [
        [{ url: "https://a.example/", active: true }, "https://a.example/#x", "https://b.example/"],
        ["https://b.example/"],
      ],
    });
    const [w1] = h.fake.windowIds() as [number];
    expect(await h.ok("tabs.closeDuplicates", { windowId: w1 })).toBe(1);
    expect(h.fake.urlsOf(w1)).toEqual(["https://a.example/", "https://b.example/"]);
    expect(await h.ok("tabs.closeDuplicates", {})).toBe(1);
  });
});

describe("pomodoro", () => {
  it("start / alarm / skip / stop", async () => {
    const h = await setup();
    const s = await h.ok("pomodoro.start", {});
    expect(s).toMatchObject({ phase: "work", round: 1 });
    expect(h.fake.alarms.get("pomodoro")?.when).toBe(s.endsAt);
    // early alarm re-arms
    await h.svc.onAlarm("pomodoro");
    expect(stored<PomodoroState>(h.fake, Keys.pomodoro)?.phase).toBe("work");
    h.fake.advance(25 * 60_000);
    await h.svc.onAlarm("pomodoro");
    expect(stored<PomodoroState>(h.fake, Keys.pomodoro)?.phase).toBe("break");
    expect(h.fake.notifications).toHaveLength(1);
    expect(h.fake.notifications[0]).toMatchObject({
      title: "Focus finished",
      message: "Short break started",
    });
    const skipped = await h.ok("pomodoro.skip", {});
    expect(skipped?.phase).toBe("work");
    expect(await h.ok("pomodoro.stop", {})).toBeNull();
    expect(h.fake.alarms.has("pomodoro")).toBe(false);
    expect(await h.ok("pomodoro.skip", {})).toBeNull();
    await h.svc.onAlarm("pomodoro");
  });
});

describe("pomodoro notification text", () => {
  it("uses the localized title, body and phase names", async () => {
    const h = await setup();
    h.fake.messages.set("pomoNotifyTitle", "$1 terminado");
    h.fake.messages.set("pomoNotifyBody", "$1 iniciado");
    h.fake.messages.set("dashPomodoroWork", "Enfoque");
    h.fake.messages.set("dashPomodoroBreak", "Descanso corto");
    await h.ok("pomodoro.start", {});
    h.fake.advance(25 * 60_000);
    await h.svc.onAlarm("pomodoro");
    expect(h.fake.notifications).toHaveLength(1);
    expect(h.fake.notifications[0]).toMatchObject({
      title: "Enfoque terminado",
      message: "Descanso corto iniciado",
    });
  });

  it("falls back to English when the messages are empty", async () => {
    const h = await setup();
    h.fake.messages.set("pomoNotifyTitle", "  ");
    await h.ok("pomodoro.start", {});
    h.fake.advance(25 * 60_000);
    await h.svc.onAlarm("pomodoro");
    expect(h.fake.notifications[0]).toMatchObject({
      title: "Focus finished",
      message: "Short break started",
    });
  });
});

describe("shortcuts and badge", () => {
  it("toggle-side-panel / open-search open UI synchronously", async () => {
    const h = await setup({ windows: [["https://a.example/"]] });
    const w = h.fake.windowIds()[0] as number;
    h.fake.fireCommand("toggle-side-panel", { windowId: w });
    expect(h.fake.sidePanelOpened).toEqual([w]); // no await needed: synchronous
    h.fake.fireCommand("open-search", { windowId: w });
    expect(h.fake.popupOpened).toBe(1);
    h.fake.popupAvailable = false;
    h.fake.fireCommand("open-search", { windowId: w });
    expect(h.fake.sidePanelOpened).toEqual([w, w]);
  });

  it("toggle-side-panel closes a connected panel instead of opening", async () => {
    const h = await setup({ windows: [["https://a.example/"]] });
    const w = h.fake.windowIds()[0] as number;
    h.fake.sidePanelPresent.add(w);
    h.fake.fireCommand("toggle-side-panel", { windowId: w });
    expect(h.fake.sidePanelClosed).toEqual([w]);
    expect(h.fake.sidePanelOpened).toEqual([]);
    h.fake.fireCommand("toggle-side-panel", { windowId: w });
    expect(h.fake.sidePanelOpened).toEqual([w]);
  });

  it("toggle-side-panel without a command tab opens at once, or closes the focused window's open panel", async () => {
    const h = await setup({ windows: [["https://a.example/"], ["https://b.example/"]] });
    const [w1, w2] = h.fake.windowIds() as [number, number];
    h.fake.focusedWindowId = w2;
    // No panel open: opens synchronously (current window) and closes nothing.
    h.fake.fireCommand("toggle-side-panel");
    expect(h.fake.sidePanelOpened).toEqual([-2]);
    // The panel the open just created connects before the window lookup answers: kept.
    h.fake.setSidePanelPresent(w2, true);
    await settle();
    expect(h.fake.sidePanelClosed).toEqual([]);
    // Open in the last focused window (and in another one): only the focused one closes.
    h.fake.setSidePanelPresent(w1, true);
    h.fake.fireCommand("toggle-side-panel");
    await settle();
    expect(h.fake.sidePanelClosed).toEqual([w2]);
    expect(h.fake.sidePanelPresent.has(w1)).toBe(true);
  });

  it("publishes the open side panel windows to storage.session on every change", async () => {
    const h = await setup({ windows: [["https://a.example/"], ["https://b.example/"]] });
    const [w1, w2] = h.fake.windowIds() as [number, number];
    h.fake.setSidePanelPresent(w2, true);
    h.fake.setSidePanelPresent(w1, true);
    await settle();
    expect(h.fake.session.get(BgKeys.sidePanelOpen)).toEqual([w1, w2].sort((a, b) => a - b));
    h.fake.setSidePanelPresent(w1, false);
    await settle();
    expect(h.fake.session.get(BgKeys.sidePanelOpen)).toEqual([w2]);
  });

  describe("a fresh worker and the stored side panel list", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("keeps the previous list while pages reconnect; [] only if none reports in time", async () => {
      const h = await setup({ windows: [["https://a.example/"], ["https://b.example/"]] });
      const [w1, w2] = h.fake.windowIds() as [number, number];
      await vi.advanceTimersByTimeAsync(PANEL_SETTLE_MS);
      expect(h.fake.session.get(BgKeys.sidePanelOpen)).toEqual([]); // nothing reported: none open
      h.fake.setSidePanelPresent(w1, true);
      await vi.advanceTimersByTimeAsync(0);
      expect(h.fake.session.get(BgKeys.sidePanelOpen)).toEqual([w1]);

      // Restart: the stored list is left as is (no flap to []); the reconnecting page publishes.
      await h.restart();
      await vi.advanceTimersByTimeAsync(500);
      expect(h.fake.session.get(BgKeys.sidePanelOpen)).toEqual([w1]);
      h.fake.setSidePanelPresent(w2, true);
      await vi.advanceTimersByTimeAsync(0);
      expect(h.fake.session.get(BgKeys.sidePanelOpen)).toEqual([w1, w2].sort((a, b) => a - b));
      await vi.advanceTimersByTimeAsync(PANEL_SETTLE_MS);
      expect(h.fake.session.get(BgKeys.sidePanelOpen)).toEqual([w1, w2].sort((a, b) => a - b));

      // Restart with no page reconnecting (they were closed meanwhile): [] after the delay.
      h.fake.sidePanelPresent.clear();
      await h.restart();
      await vi.advanceTimersByTimeAsync(PANEL_SETTLE_MS - 1);
      expect(h.fake.session.get(BgKeys.sidePanelOpen)).toEqual([w1, w2].sort((a, b) => a - b));
      await vi.advanceTimersByTimeAsync(1);
      expect(h.fake.session.get(BgKeys.sidePanelOpen)).toEqual([]);
    });
  });

  it("sidepanel.close asks the connected panel to close; a no-op otherwise", async () => {
    const h = await setup({ windows: [["https://a.example/"]] });
    const w = h.fake.windowIds()[0] as number;
    expect(await h.ok("sidepanel.close", { windowId: w })).toBeNull();
    expect(h.fake.sidePanelClosed).toEqual([]);
    h.fake.setSidePanelPresent(w, true);
    expect(await h.ok("sidepanel.close", { windowId: w })).toBeNull();
    expect(h.fake.sidePanelClosed).toEqual([w]);
    await settle();
    expect(h.fake.session.get(BgKeys.sidePanelOpen)).toEqual([]);
    expect(await h.rpc("sidepanel.close", { windowId: "x" as never })).toMatchObject({
      code: "invalid",
    });
  });

  it("workspace shortcuts fall back to the last focused normal window", async () => {
    const h = await setup({
      windows: [[{ url: "https://a.example/", active: true }, "https://b.example/"]],
      before: (f) => seedWorkspace(f, "B", ["https://bb.example/"]),
      services: { debounceMs: 60_000 },
    });
    const w = h.fake.windowIds()[0] as number;
    await h.ok("workspace.create", { name: "A", color: "red", fromWindowId: w });
    const active = () =>
      stored<{ activeWorkspaceId: string }>(h.fake, Keys.window(w))?.activeWorkspaceId;
    // Non-normal window (unknown to the windows port): falls back.
    await h.svc.shortcuts.handle("next-workspace", { windowId: 987654 });
    expect(active()).toBe("B");
    // No tab at all: falls back.
    await h.svc.shortcuts.handle("prev-workspace");
    expect(active()).not.toBe("B");
    // Normal window: used as given.
    await h.svc.shortcuts.handle("next-workspace", { windowId: w });
    expect(active()).toBe("B");
  });

  it("workspace shortcuts do nothing without a normal window", async () => {
    const h = await setup({ windows: [] });
    await h.svc.shortcuts.handle("next-workspace", { windowId: 5 });
    await h.svc.shortcuts.handle("suspend-other-tabs");
  });

  it("next/prev workspace and suspend-other-tabs go through the router", async () => {
    const h = await setup({
      windows: [[{ url: "https://a.example/", active: true }, "https://b.example/"]],
      before: (f) => seedWorkspace(f, "B", ["https://bb.example/"]),
      services: { debounceMs: 60_000 },
    });
    const w = h.fake.windowIds()[0] as number;
    await h.ok("workspace.create", { name: "A", color: "red", fromWindowId: w });
    await h.svc.shortcuts.handle("next-workspace", { windowId: w });
    expect(stored<{ activeWorkspaceId: string }>(h.fake, Keys.window(w))?.activeWorkspaceId).toBe(
      "B",
    );
    await h.svc.shortcuts.handle("prev-workspace", { windowId: w });
    await h.svc.shortcuts.handle("suspend-other-tabs", { windowId: w });
    await h.svc.shortcuts.handle("unknown");
    await h.svc.shortcuts.handle("next-workspace");
    await settle();
  });

  it("badge shows the emoji or initial", async () => {
    expect(badgeText(null)).toBe("");
    const meta = {
      id: "a",
      name: "work",
      color: "red",
      kind: "named",
      resources: [],
      createdAt: 0,
      updatedAt: 0,
      rev: 0,
    } as WorkspaceMeta;
    expect(badgeText(meta)).toBe("W");
    expect(badgeText({ ...meta, emoji: "🚀" })).toBe("🚀");
    expect(badgeText({ ...meta, kind: "unsorted" })).toBe("");
    const h = await setup({
      windows: [["https://a.example/", "https://b.example/"]],
      services: { debounceMs: 60_000 },
    });
    const w = h.fake.windowIds()[0] as number;
    await h.ok("workspace.create", { name: "Zeta", color: "red", fromWindowId: w });
    const second = h.fake.tabsOf(w)[1]?.id as number;
    h.fake.activate(second);
    await settle();
    expect(h.fake.badges.get(second)).toBe("Z");
  });
});

describe("recovery screen commands", () => {
  const entry = (opId: string) => ({
    opId,
    windowId: 1,
    from: null,
    to: "A",
    stage: "opening",
    incoming: [],
    fromSnapshot: null,
    reason: "window closed",
    abandonedAt: 1,
  });
  const pending = (h: Awaited<ReturnType<typeof setup>>) =>
    stored<{ entries: Array<{ opId: string }> }>(h.fake, "recovery:pending");

  it("recovery.dismiss removes a subset, then everything; unknown ids remove nothing", async () => {
    const h = await setup();
    h.fake.local.set("recovery:pending", { entries: [entry("a"), entry("b"), entry("c")] });

    expect(await h.ok("recovery.dismiss", { opIds: ["b"] })).toBe(1);
    expect(pending(h)?.entries.map((e) => e.opId)).toEqual(["a", "c"]);

    expect(await h.ok("recovery.dismiss", { opIds: ["zzz"] })).toBe(0);
    expect(pending(h)?.entries.map((e) => e.opId)).toEqual(["a", "c"]);

    expect(await h.ok("recovery.dismiss", {})).toBe(2);
    expect(pending(h)).toBeUndefined();
    expect(await h.ok("recovery.dismiss", {})).toBe(0);
  });

  it("recovery.dismiss removes the record when the last entry goes", async () => {
    const h = await setup();
    h.fake.local.set("recovery:pending", { entries: [entry("a")] });
    expect(await h.ok("recovery.dismiss", { opIds: ["a", "unknown"] })).toBe(1);
    expect(pending(h)).toBeUndefined();
  });

  it("system.purgeCorrupt defaults to every corrupt:* key and accepts import:failed", async () => {
    const h = await setup();
    const rec = { key: "x", raw: 1, error: "bad", at: 1 };
    h.fake.local.set("corrupt:ws:meta:x", rec);
    h.fake.local.set("corrupt:settings", rec);
    h.fake.local.set("import:failed", { reason: "r", error: "e", at: 1 });

    expect(await h.ok("system.purgeCorrupt", {})).toBe(2);
    expect(stored(h.fake, "corrupt:ws:meta:x")).toBeUndefined();
    expect(stored(h.fake, "corrupt:settings")).toBeUndefined();
    expect(stored(h.fake, "import:failed")).toBeDefined();
    expect(await h.ok("system.purgeCorrupt", {})).toBe(0);

    expect(await h.ok("system.purgeCorrupt", { keys: ["import:failed"] })).toBe(1);
    expect(stored(h.fake, "import:failed")).toBeUndefined();
  });

  it("system.purgeCorrupt rejects keys outside the allowed families", async () => {
    const h = await setup({ before: (f) => seedWorkspace(f, "A", []) });
    for (const keys of [["ws:meta:A"], ["corrupt:x", "settings"], ["ws:index"]]) {
      expect(await h.rpc("system.purgeCorrupt", { keys })).toMatchObject({ code: "invalid" });
    }
    expect(stored(h.fake, Keys.wsMeta("A"))).toBeDefined();
  });
});

describe("system.onboarded", () => {
  it("stamps meta.onboardedAt and keeps the other meta fields", async () => {
    const h = await setup();
    const before = stored<Meta>(h.fake, Keys.meta);
    expect(before?.onboardedAt).toBeUndefined();
    expect(await h.ok("system.onboarded", {})).toBeNull();
    const after = stored<Meta>(h.fake, Keys.meta);
    expect(after).toEqual({ ...before, onboardedAt: h.fake.clock });
    h.fake.clock += 5_000;
    await h.ok("system.onboarded", {});
    expect(stored<Meta>(h.fake, Keys.meta)?.onboardedAt).toBe(h.fake.clock);
  });

  it("tolerates a missing meta (nothing is written)", async () => {
    const h = await setup();
    h.fake.local.delete(Keys.meta);
    expect(await h.ok("system.onboarded", {})).toBeNull();
    expect(stored(h.fake, Keys.meta)).toBeUndefined();
  });
});

describe("workspace.deleteAll", () => {
  it("trashes every workspace (named and Unsorted), clears the index and detaches windows", async () => {
    const h = await setup({
      windows: [["https://a.example/"], ["https://b.example/"]],
      before: (f) => {
        seedWorkspace(f, "A", ["https://a.example/"]);
        seedWorkspace(f, "U", [], { kind: "unsorted" });
        f.local.set(Keys.todos("A"), { items: [todo("x")], rev: 1 });
        f.local.set(Keys.notes("global"), { content: "n", updatedAt: 1, rev: 1 });
      },
    });
    const [w1, w2] = h.fake.windowIds() as [number, number];
    // the first window matched workspace A at init
    expect(stored<WindowState>(h.fake, Keys.window(w1))?.activeWorkspaceId).toBe("A");
    const before = stored<Trash>(h.fake, Keys.trash)?.items.length ?? 0;
    const index = stored<string[]>(h.fake, Keys.wsIndex) ?? [];
    expect(await h.ok("workspace.deleteAll", {})).toEqual({ workspaces: index.length });
    const items = stored<Trash>(h.fake, Keys.trash)?.items ?? [];
    expect(items).toHaveLength(before + index.length);
    expect(items.filter((i) => i.kind === "workspace").map((i) => i.id).length).toBe(index.length);
    expect(stored<string[]>(h.fake, Keys.wsIndex)).toEqual([]);
    for (const id of index) {
      expect(h.fake.local.has(Keys.wsMeta(id))).toBe(false);
      expect(h.fake.local.has(Keys.wsTabs(id))).toBe(false);
    }
    expect(stored<WindowState>(h.fake, Keys.window(w1))?.activeWorkspaceId).toBeNull();
    expect(stored<WindowState>(h.fake, Keys.window(w2))?.activeWorkspaceId ?? null).toBeNull();
    // notes and todos stay; the tabs of the open window stay
    expect(h.fake.local.has(Keys.todos("A"))).toBe(true);
    expect(h.fake.local.has(Keys.notes("global"))).toBe(true);
    expect(h.fake.tabsOf(w1).length).toBeGreaterThan(0);
    // restoring one from the trash brings it back
    const trashed = items.find((i) => i.kind === "workspace" && i.meta.id === "A");
    await h.ok("trash.restore", { trashId: trashed?.id as string });
    expect(stored<string[]>(h.fake, Keys.wsIndex)).toEqual(["A"]);
  });

  it("is busy while a switch runs", async () => {
    const h = await setup({
      windows: [["https://a.example/"]],
      before: (f) => seedWorkspace(f, "A", ["https://a.example/"]),
    });
    const w = h.fake.windowIds()[0] as number;
    h.svc.engine.lockWindow(w);
    expect(await h.rpc("workspace.deleteAll", {})).toMatchObject({ code: "busy" });
    expect(stored<string[]>(h.fake, Keys.wsIndex)).toContain("A");
    h.svc.engine.unlockWindow(w);
    expect(await h.ok("workspace.deleteAll", {})).toMatchObject({ workspaces: expect.any(Number) });
  });
});

describe("data.eraseAll", () => {
  it("removes every record, restores defaults, keeps onboardedAt and re-inits", async () => {
    const h = await setup({
      windows: [["https://a.example/"]],
      before: (f) => {
        seedWorkspace(f, "A", ["https://a.example/"]);
        f.local.set(Keys.todos("A"), { items: [todo("x")], rev: 1 });
        f.local.set(Keys.notes("global"), { content: "n", updatedAt: 1, rev: 1 });
        f.local.set(Keys.pomodoro, { phase: "work", endsAt: 1, round: 1 });
        f.local.set(BgKeys.syncStatus, { enabled: false });
        f.local.set(BgKeys.corrupt("ws:meta:zzz"), { bad: true });
        f.local.set(Keys.opSwitch(99), { stale: true });
      },
    });
    await h.ok("settings.update", { patch: { theme: "dark" } });
    await h.ok("system.onboarded", {});
    const onboardedAt = stored<Meta>(h.fake, Keys.meta)?.onboardedAt;
    h.fake.local.set(Keys.opSwitch(99), { stale: true });
    h.fake.session.set("lk:123", { tabs: [], groups: [] });

    h.fake.clock += 1000;
    expect(await h.ok("data.eraseAll", {})).toBeNull();

    const keys = [...h.fake.local.keys()];
    for (const gone of [
      Keys.wsMeta("A"),
      Keys.wsTabs("A"),
      Keys.todos("A"),
      Keys.notes("global"),
      Keys.pomodoro,
      BgKeys.syncStatus,
      BgKeys.corrupt("ws:meta:zzz"),
      Keys.opSwitch(99),
    ]) {
      expect(keys).not.toContain(gone);
    }
    expect(stored<Trash>(h.fake, Keys.trash)?.items).toEqual([]);
    // the open window gets its Unsorted workspace at once, holding its tabs
    const index = stored<string[]>(h.fake, Keys.wsIndex) ?? [];
    expect(index).toHaveLength(1);
    expect(stored<WorkspaceMeta>(h.fake, Keys.wsMeta(index[0] as string))?.kind).toBe("unsorted");
    const w = h.fake.windowIds()[0] as number;
    expect(stored<WindowState>(h.fake, Keys.window(w))?.activeWorkspaceId).toBe(index[0]);
    expect(stored<{ theme: string }>(h.fake, Keys.settings)?.theme).toBe("system");
    const meta = stored<Meta>(h.fake, Keys.meta);
    expect(meta?.onboardedAt).toBe(onboardedAt);
    expect(meta?.installedAt).toBe(h.fake.clock);
    expect(h.fake.session.has("lk:123")).toBe(false);
    expect(h.fake.session.has(Keys.epoch)).toBe(true);
    expect(h.svc.initReport?.errors).toEqual([]);
    expect(await h.svc.ctx.ports.alarms.getAll()).toContain("flush-dirty");
    // still working: a workspace can be created again
    const created = await h.ok("workspace.create", { name: "New", color: "blue" });
    expect(stored<string[]>(h.fake, Keys.wsIndex)).toEqual([...index, created.id]);
  });

  it("without onboardedAt, init writes a fresh meta; busy while a switch runs", async () => {
    const h = await setup({ before: (f) => seedWorkspace(f, "A", []) });
    h.svc.engine.lockWindow(1);
    expect(await h.rpc("data.eraseAll", {})).toMatchObject({ code: "busy" });
    expect(h.fake.local.has(Keys.wsMeta("A"))).toBe(true);
    h.svc.engine.unlockWindow(1);
    await h.ok("data.eraseAll", {});
    expect(stored<Meta>(h.fake, Keys.meta)?.onboardedAt).toBeUndefined();
    expect(stored<Meta>(h.fake, Keys.meta)?.schemaVersion).toBe(1);
  });
});

describe("regression fixes", () => {
  it("mergeOrder: named ids take their places in the current order; repeats are refused", () => {
    expect(mergeOrder(["A", "U", "B", "C"], ["C", "A", "B"])).toEqual(["C", "U", "A", "B"]);
    // a page that missed a new Unsorted (N) and a deletion (X)
    expect(mergeOrder(["A", "N", "B"], ["B", "X", "A"])).toEqual(["B", "N", "A"]);
    expect(mergeOrder(["A", "B"], ["A", "A"])).toBeNull();
  });

  it("eraseAll re-runs init inside its lane without deadlocking on a dirty window (C1)", async () => {
    const h = await setup({
      windows: [["https://a.example/"]],
      before: (f) => seedWorkspace(f, "A", ["https://a.example/"]),
    });
    const w = h.fake.windowIds()[0] as number;
    // A tab event lands while the erase runs: its dirty marker is in storage when init reads it,
    // so init flushes that window (formerly through window lanes the erase itself held).
    h.fake.failNext("storage.set", {
      when: (items) => {
        if (items && typeof items === "object" && Keys.settings in items) {
          h.fake.local.set(Keys.dirty(w), 1);
        }
        return false;
      },
    });
    const done = h.rpc("data.eraseAll", {});
    const timeout = new Promise((r) => setTimeout(() => r("timeout"), 2000));
    expect(await Promise.race([done, timeout])).toMatchObject({ ok: true });
    h.fake.clearFailures();
    expect(h.svc.initReport?.flushed).toEqual([w]);
    // the lanes are free again
    await h.ok("workspace.create", { name: "After", color: "blue" });
  });

  it("a failed erase re-init leaves the worker degraded; the next command retries init (C4)", async () => {
    const h = await setup({ before: (f) => seedWorkspace(f, "A", []) });
    h.fake.failNext("storage.set", {
      when: (items) =>
        !!items && typeof items === "object" && Keys.migration(1) in (items as object),
    });
    expect(await h.rpc("data.eraseAll", {})).toMatchObject({ ok: false });
    expect(h.svc.barrier.isDegraded).toBe(true);
    expect(h.fake.local.has(Keys.meta)).toBe(false);
    // the next command re-attempts init (normal retry path), then runs
    await h.ok("workspace.create", { name: "After", color: "blue" });
    expect(h.svc.barrier.isDegraded).toBe(false);
    expect(stored<Meta>(h.fake, Keys.meta)?.schemaVersion).toBe(1);
    expect(await h.svc.ctx.ports.alarms.getAll()).toContain("flush-dirty");
  });

  it("record writes carry installedAt: an edit from before an erase is refused (C2)", async () => {
    const h = await setup();
    const at = stored<Meta>(h.fake, Keys.meta)?.installedAt as number;
    await h.ok("note.set", { scope: "global", content: "kept", expectedRev: 0, installedAt: at });
    h.fake.clock += 1000;
    await h.ok("data.eraseAll", {});
    expect(h.fake.local.has(Keys.notes("global"))).toBe(false);
    // a save queued before the erase (old installedAt, expectedRev 0 of a new note) arrives late
    for (const [type, payload] of [
      ["note.set", { scope: "global", content: "old", expectedRev: 0, installedAt: at }],
      ["todo.set", { scope: "global", items: [todo("t")], expectedRev: 0, installedAt: at }],
      ["quicklink.set", { items: [], expectedRev: 1, installedAt: at }],
    ] as const) {
      expect(await h.rpc(type, payload as never)).toMatchObject({ ok: false, code: "conflict" });
    }
    expect(h.fake.local.has(Keys.notes("global"))).toBe(false);
    expect(h.fake.local.has(Keys.todos("global"))).toBe(false);
    const fresh = stored<Meta>(h.fake, Keys.meta)?.installedAt as number;
    await h.ok("note.set", { scope: "global", content: "new", expectedRev: 0, installedAt: fresh });
  });

  it("a note save is serialised with delete + purge of its workspace (C3)", async () => {
    const h = await setup({ before: (f) => seedWorkspace(f, "A", []) });
    expect(recordLanes(Keys.notes("A"), "A")).toContain("key:ws:meta");
    expect(recordLanes(Keys.notes("global"), "global")).toEqual([`key:${Keys.notes("global")}`]);
    const results = await Promise.all([
      h.rpc("workspace.delete", { id: "A" }),
      h.rpc("trash.purge", {}),
      h.rpc("note.set", { scope: "A", content: "late" }),
    ]);
    expect(results[2]).toMatchObject({ ok: false, code: "not_found" });
    expect(h.fake.local.has(Keys.notes("A"))).toBe(false);
  });

  it("delete-all: a failed record removal keeps the index; the retry finishes without duplicates (C5)", async () => {
    const h = await setup({ before: (f) => seedWorkspace(f, "A", ["https://a.example/"]) });
    h.fake.failNext("storage.remove", {
      when: (keys) => Array.isArray(keys) && keys.includes(Keys.wsMeta("A")),
    });
    expect(await h.rpc("workspace.deleteAll", {})).toMatchObject({ ok: false });
    expect(stored<string[]>(h.fake, Keys.wsIndex)).toContain("A");
    expect(h.fake.local.has(Keys.wsMeta("A"))).toBe(true);
    await h.ok("workspace.deleteAll", {});
    expect(stored<string[]>(h.fake, Keys.wsIndex)).toEqual([]);
    expect(h.fake.local.has(Keys.wsMeta("A"))).toBe(false);
    const copies = (stored<Trash>(h.fake, Keys.trash)?.items ?? []).filter(
      (i) => i.kind === "workspace" && i.meta.id === "A",
    );
    expect(copies).toHaveLength(1);
  });

  it("delete-all snapshots open windows first: the trash copy has a tab opened just before (C8)", async () => {
    const h = await setup({
      windows: [["https://a.example/"]],
      before: (f) => seedWorkspace(f, "A", ["https://a.example/"]),
    });
    const w = h.fake.windowIds()[0] as number;
    expect(stored<WindowState>(h.fake, Keys.window(w))?.activeWorkspaceId).toBe("A");
    h.fake.openTab(w, "https://fresh.example/");
    await h.ok("workspace.deleteAll", {});
    const copy = (stored<Trash>(h.fake, Keys.trash)?.items ?? []).find(
      (i) => i.kind === "workspace" && i.meta.id === "A",
    );
    expect(copy?.kind === "workspace" && copy.tabs.tabs.map((t) => t.url)).toContain(
      "https://fresh.example/",
    );
  });

  it("purge: scoped records a failed sweep left are removed by a retry (C7)", async () => {
    const h = await setup({
      before: (f) => {
        seedWorkspace(f, "A", []);
        f.local.set(Keys.notes("A"), { content: "n", updatedAt: 1, rev: 1 });
      },
    });
    await h.ok("workspace.delete", { id: "A" });
    h.fake.failNext("storage.remove", {
      when: (keys) => Array.isArray(keys) && keys.includes(Keys.notes("A")),
    });
    expect(await h.rpc("trash.purge", {})).toMatchObject({ ok: false });
    expect(stored<Trash>(h.fake, Keys.trash)?.items).toEqual([]);
    expect(h.fake.local.has(Keys.notes("A"))).toBe(true);
    // Empty trash again (the trash is already empty) and the hourly purge both sweep
    expect(await h.ok("trash.purge", {})).toBe(0);
    expect(h.fake.local.has(Keys.notes("A"))).toBe(false);
    h.fake.local.set(Keys.todos("A"), { items: [], rev: 1 });
    await h.svc.onAlarm("trash-purge");
    expect(h.fake.local.has(Keys.todos("A"))).toBe(false);
  });

  it("purge keeps the notes of a workspace whose meta was quarantined", async () => {
    const h = await setup({
      before: (f) => {
        f.local.set(Keys.notes("Q"), { content: "n", updatedAt: 1, rev: 1 });
        f.local.set(BgKeys.corrupt(Keys.wsMeta("Q")), {
          key: Keys.wsMeta("Q"),
          raw: { bad: true },
          error: "e",
          at: 1,
        });
      },
    });
    await h.ok("trash.purge", {});
    expect(h.fake.local.has(Keys.notes("Q"))).toBe(true);
  });

  it("eraseAll leaves storage.sync alone", async () => {
    const h = await setup();
    h.fake.sync.set("settings", { theme: "dark" });
    await h.ok("data.eraseAll", {});
    expect(h.fake.sync.get("settings")).toEqual({ theme: "dark" });
  });

  it("eraseAll waits for last-known writes and leaves no lk copy of a closed window", async () => {
    const h = await setup({ windows: [["https://a.example/"]] });
    const w = h.fake.windowIds()[0] as number;
    h.fake.openTab(w, "https://b.example/");
    await h.ok("data.eraseAll", {});
    await settle();
    const lk = Object.keys(await h.svc.ctx.ports.session.getAll()).filter((k) =>
      k.startsWith("lk:"),
    );
    // only the live window's re-seeded copy, holding what is open now
    expect(lk).toEqual([BgKeys.lk(w)]);
  });
});
