// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const switchTo = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../actions", async (orig) => ({
  ...(await orig<typeof import("../actions")>()),
  switchTo,
}));

import { setTransport } from "@/messaging/client";
import type { RpcRequest } from "@/messaging/commands";
import { store } from "../store";
import { ErrorBanner } from "./ErrorBanner";
import { WorkspaceForm } from "./WorkspaceForm";

const sent: RpcRequest[] = [];
const named = { id: "a", kind: "named", name: "A" } as never;
const unsorted = { id: "u", kind: "unsorted", name: "" } as never;

beforeEach(() => {
  sent.length = 0;
  switchTo.mockClear();
  setTransport(async (msg: RpcRequest) => {
    sent.push(msg);
    return { ok: true, value: { id: "new" } };
  });
  vi.stubGlobal("chrome", { runtime: { getURL: (p: string) => `chrome-extension://x${p}` } });
  store.metas.value = { a: named, u: unsorted };
  store.windowId.value = 1;
  store.windowStates.value = { "1": { activeWorkspaceId: "a" } as never };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setTransport(null);
});

const create = async (name: string) => {
  fireEvent.input(screen.getByLabelText("Workspace name"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
};

describe("WorkspaceForm", () => {
  it("an empty workspace created in a window switches that window to it", async () => {
    const onClose = vi.fn();
    render(<WorkspaceForm switchToNew onClose={onClose} />);
    await create("New");
    await waitFor(() => expect(switchTo).toHaveBeenCalledWith("new"));
    expect(sent[0]).toMatchObject({ type: "workspace.create", payload: { name: "New" } });
    expect(onClose).toHaveBeenCalled();
  });

  it("the dashboard (its own window resolved, no switchToNew) only creates", async () => {
    // The dashboard tab knows its window (store.ts resolveWindowId): switching would close it.
    render(<WorkspaceForm onClose={() => {}} />);
    await create("New");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(switchTo).not.toHaveBeenCalled();
  });

  it("without a window it only creates", async () => {
    store.windowId.value = null;
    render(<WorkspaceForm switchToNew onClose={() => {}} />);
    expect(screen.queryByText("Empty workspace")).toBeNull();
    await create("New");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(switchTo).not.toHaveBeenCalled();
  });

  it("says copy on a named workspace and save on Unsorted", () => {
    render(<WorkspaceForm onClose={() => {}} />);
    expect(screen.getByText("Copy this window's tabs")).toBeTruthy();
    cleanup();
    store.windowStates.value = { "1": { activeWorkspaceId: "u" } as never };
    render(<WorkspaceForm onClose={() => {}} />);
    expect(screen.getByText("Save this window's tabs")).toBeTruthy();
  });

  it("copying the window's tabs does not switch", async () => {
    render(<WorkspaceForm switchToNew onClose={() => {}} />);
    fireEvent.click(screen.getByRole("radio", { name: "Copy this window's tabs" }));
    await create("New");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ payload: { fromWindowId: 1 } });
    expect(switchTo).not.toHaveBeenCalled();
  });
});

describe("ErrorBanner", () => {
  it("shows the headline and the specific message inside the live region", async () => {
    const { uiError } = await import("../actions");
    uiError.value = { text: "That is not allowed.", detail: "name already used" };
    render(<ErrorBanner />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("That is not allowed.");
    expect(alert.textContent).toContain("name already used");
    uiError.value = null;
  });
});
