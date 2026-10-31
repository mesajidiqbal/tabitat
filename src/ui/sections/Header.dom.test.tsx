// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn(async () => null));
vi.mock("@/messaging/client", () => ({ send }));

import { store } from "../store";
import { Header } from "./Header";

const open = vi.fn(async () => {});

beforeEach(() => {
  send.mockClear();
  open.mockClear();
  vi.stubGlobal("chrome", {
    runtime: { getURL: (p: string) => `chrome-extension://x${p}` },
    sidePanel: { open },
    // Not a popup page: closePopup() does nothing.
    extension: { getViews: () => [] },
  });
  store.windowId.value = 5;
  store.sidePanelOpen.value = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Header side panel button", () => {
  it("offers Open while this window has no panel, and opens it synchronously", () => {
    store.sidePanelOpen.value = [9];
    render(<Header variant="popup" onSearch={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Open side panel (s)" }));
    expect(open).toHaveBeenCalledExactlyOnceWith({ windowId: 5 });
    expect(send).not.toHaveBeenCalled();
  });

  it("offers Close while this window's panel is open and asks the worker to close it", () => {
    store.sidePanelOpen.value = [9, 5];
    render(<Header variant="popup" onSearch={() => {}} />);
    expect(screen.queryByRole("button", { name: "Open side panel (s)" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close side panel (s)" }));
    expect(send).toHaveBeenCalledExactlyOnceWith("sidepanel.close", { windowId: 5 });
    expect(open).not.toHaveBeenCalled();
  });
});

describe("Header workspace menu", () => {
  const meta = (id: string, name: string, kind: "named" | "unsorted" = "named") =>
    ({ id, name, kind, color: "blue" }) as never;

  it("lists workspaces, switches on pick, and stays inside the viewport", () => {
    store.metas.value = {
      a: meta("a", "Alpha"),
      b: meta("b", "Beta"),
      u: meta("u", "x", "unsorted"),
    };
    store.index.value = ["u", "a", "b"];
    store.windowId.value = 5;
    const orig = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const left = this.getAttribute("role") === "menu" ? -30 : 0;
      return {
        left,
        right: left + 100,
        top: 0,
        bottom: 20,
        width: 100,
        height: 20,
        x: left,
        y: 0,
      } as DOMRect;
    };
    try {
      render(<Header variant="popup" onSearch={() => {}} />);
      fireEvent.click(screen.getByRole("button", { name: /Workspace menu/ }));
      const items = screen.getAllByRole("menuitemradio").map((e) => e.textContent);
      expect(items[0]).toContain("Alpha");
      expect(items[1]).toContain("Beta");
      expect(items[2]).toContain("Unsorted");
      expect(screen.getByRole("menu").style.left).toBe("0px");
    } finally {
      HTMLElement.prototype.getBoundingClientRect = orig;
    }
  });

  it("switches to the picked workspace", async () => {
    store.metas.value = { a: meta("a", "Alpha"), b: meta("b", "Beta") };
    store.index.value = ["a", "b"];
    store.windowId.value = 5;
    render(<Header variant="popup" onSearch={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Workspace menu/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Beta/ }));
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith("workspace.switch", { windowId: 5, workspaceId: "b" }),
    );
  });
});
