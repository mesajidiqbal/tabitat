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
