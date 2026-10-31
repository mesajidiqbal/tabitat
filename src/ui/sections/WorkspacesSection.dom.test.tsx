// @vitest-environment happy-dom
// biome-ignore-all lint/a11y/useSemanticElements: ARIA grid of div rows
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceMeta } from "@/core/model/types";

const switchTo = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../actions", async (orig) => ({
  ...(await orig<typeof import("../actions")>()),
  switchTo,
}));

import { setTransport } from "@/messaging/client";
import type { RpcRequest } from "@/messaging/commands";
import { moveWorkspace } from "../actions";
import { switchNth } from "../hooks/useSurface";
import { canMove, store, workspaces } from "../store";
import { WorkspacesSection } from "./WorkspacesSection";

const meta = (id: string, name: string, kind: "named" | "unsorted" = "named"): WorkspaceMeta => ({
  id,
  name,
  color: "blue",
  kind,
  resources: [],
  createdAt: 0,
  updatedAt: 0,
  rev: 1,
});
// Index order: u1 (Unsorted) between named ones; the window shows "b".
const METAS = [
  meta("a", "Alpha"),
  meta("u1", "", "unsorted"),
  meta("b", "Beta"),
  meta("c", "Gamma"),
];

const sent: RpcRequest[] = [];
beforeEach(() => {
  sent.length = 0;
  switchTo.mockClear();
  setTransport(async (msg: RpcRequest) => {
    sent.push(msg);
    return { ok: true, value: null };
  });
  vi.stubGlobal("chrome", { runtime: { getURL: (p: string) => `chrome-extension://x${p}` } });
  store.metas.value = Object.fromEntries(METAS.map((m) => [m.id, m]));
  store.index.value = METAS.map((m) => m.id);
  store.windowId.value = 1;
  store.liveWindowIds.value = [1];
  store.windowStates.value = { "1": { activeWorkspaceId: "b" } as never };
  store.ready.value = true;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setTransport(null);
});

const rows = () => screen.getAllByRole("row");
const title = (r: HTMLElement) => r.querySelector("[class*=title]")?.textContent ?? "";

describe("workspace list order and numbering", () => {
  it("keeps index order (named first, Unsorted last), the active one in place", () => {
    render(<WorkspacesSection variant="popup" />);
    expect(rows().map((r) => r.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false",
      "false",
    ]);
    expect(workspaces.value.map((m) => m.id)).toEqual(["a", "b", "c", "u1"]);
    expect(title(rows()[0] as HTMLElement)).toContain("Alpha");
  });

  it("numbers the named workspaces only; keys 1-9 follow that order", () => {
    render(<WorkspacesSection variant="popup" />);
    const cells = rows().map((r) => r.querySelector("kbd")?.textContent ?? "");
    expect(cells).toEqual(["1", "2", "3", ""]);
    switchNth(2);
    expect(switchTo).toHaveBeenCalledWith("c");
    switchNth(3);
    expect(switchTo).toHaveBeenCalledTimes(1);
  });
});

describe("move up / down", () => {
  const menuItem = async (row: number, name: string) => {
    fireEvent.click(rows()[row]?.querySelector('[data-cell="actions"] button') as HTMLElement);
    return screen.findByRole("menuitem", { name });
  };

  it("Move down sends the full index with the two named neighbours swapped", async () => {
    render(<WorkspacesSection variant="popup" />);
    fireEvent.click(await menuItem(0, "Move down"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      type: "workspace.reorder",
      payload: { ids: ["b", "u1", "a", "c"] },
    });
  });

  it("the moved row gets focus back once it renders at its new place (C10)", async () => {
    render(<WorkspacesSection variant="popup" />);
    fireEvent.click(await menuItem(0, "Move down"));
    await waitFor(() => expect(sent).toHaveLength(1));
    // The browser drops focus to the body when the focused row's node moves.
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement === document.body || document.activeElement === null).toBe(true);
    store.index.value = ["b", "u1", "a", "c"];
    await waitFor(() => {
      const row = document.activeElement?.closest('[role="row"]') as HTMLElement | null;
      expect(row && title(row)).toContain("Alpha");
    });
    expect(rows().map((r) => title(r))[1]).toContain("Alpha");
    expect((document.activeElement as HTMLElement).tabIndex).toBe(0);
  });

  it("within card peers (dashboard group) Move steps over cards of the other group", async () => {
    expect(canMove("c", ["a", "c"])).toEqual({ up: true, down: false });
    expect(canMove("a", ["a", "c"])).toEqual({ up: false, down: true });
    expect(await moveWorkspace("a", 1, ["a", "c"])).toBe(true);
    expect(sent[0]).toMatchObject({
      type: "workspace.reorder",
      payload: { ids: ["c", "u1", "b", "a"] },
    });
    expect(await moveWorkspace("c", 1, ["a", "c"])).toBe(false);
  });

  it("is disabled at the ends and for Unsorted", async () => {
    render(<WorkspacesSection variant="popup" />);
    expect((await menuItem(0, "Move up")).getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    cleanup();
    render(<WorkspacesSection variant="popup" />);
    expect((await menuItem(2, "Move down")).getAttribute("aria-disabled")).toBe("true");
    cleanup();
    render(<WorkspacesSection variant="popup" />);
    expect((await menuItem(3, "Move up")).getAttribute("aria-disabled")).toBe("true");
  });
});
