// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "@/core/model/types";

const send = vi.hoisted(() => vi.fn());
const deleteDatabase = vi.hoisted(() => vi.fn());
vi.mock("@/entrypoints/dashboard/wallpaper-db", () => ({ deleteDatabase }));
const sendEnvelope = vi.hoisted(() => vi.fn());
vi.mock("@/messaging/client", () => ({ send, sendEnvelope }));

import { DataSection } from "./DataSection";
import { type SettingsApi, SettingsApiContext } from "./SettingsContext";

/** Minimal chrome.storage.local: every key reads as unset; `onChanged` is inert. */
function stubChrome(items: Record<string, unknown> = {}) {
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async (k: string) => (typeof k === "string" && k in items ? { [k]: items[k] } : {}),
        getBytesInUse: async () => 1024,
      },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
  });
}

const api: SettingsApi = {
  settings: DEFAULT_SETTINGS,
  update: async () => true,
  saved: null,
  notice: null,
  error: null,
  epoch: 0,
  dismiss: () => {},
};

const renderData = () =>
  render(
    <SettingsApiContext.Provider value={api}>
      <DataSection />
    </SettingsApiContext.Provider>,
  );

/** Picks `file` in the backup file input (happy-dom: `files` is set by hand). */
function chooseFile(file: File) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

beforeEach(() => {
  send.mockReset();
  sendEnvelope.mockReset();
  stubChrome();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Options › Data: import backup", () => {
  it("renders the import group with the Merge / Replace choice after the export buttons", () => {
    renderData();
    const heading = screen.getByRole("heading", { name: "Import backup" });
    const exportBtn = screen.getByRole("button", { name: "Export backup" });
    // the import group follows the export group
    expect(
      exportBtn.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const merge = screen.getByRole("radio", { name: /^Merge/ }) as HTMLInputElement;
    const replace = screen.getByRole("radio", { name: /^Replace/ }) as HTMLInputElement;
    expect(merge.checked).toBe(true);
    expect(replace.checked).toBe(false);
    expect(document.querySelector('input[type="file"]')).not.toBeNull();
    // the recovery page link is gone
    expect(document.querySelector('a[href="recovery.html"]')).toBeNull();
  });

  it("a merge import asks for confirmation, then calls backup.import with the parsed file", async () => {
    sendEnvelope.mockResolvedValue({
      ok: true,
      value: { workspaces: 2, todos: 1, notes: 0, quicklinks: 3, warnings: [] },
    });
    renderData();
    const data = { format: "tabitat-backup", version: 1, data: { workspaces: [] } };
    chooseFile(new File([JSON.stringify(data)], "backup.json", { type: "application/json" }));
    await screen.findByText(/backup\.json/);
    expect(sendEnvelope).not.toHaveBeenCalled();
    screen.getByRole("button", { name: "Import" }).click();
    await waitFor(() =>
      expect(sendEnvelope).toHaveBeenCalledWith("backup.import", { file: data, mode: "merge" }),
    );
    await screen.findByText(/Imported 2 workspaces/);
  });

  it("replace mode uses an inline confirmation group, and a new file resets it", async () => {
    sendEnvelope.mockResolvedValue({
      ok: true,
      value: { workspaces: 1, todos: 0, notes: 0, quicklinks: 0, warnings: [] },
    });
    renderData();
    fireEvent.click(screen.getByRole("radio", { name: /^Replace/ }));
    const data = { format: "tabitat-backup", version: 1, data: { workspaces: [] } };
    const pick = (name: string) =>
      chooseFile(new File([JSON.stringify(data)], name, { type: "application/json" }));
    pick("one.json");
    await screen.findByText(/one\.json/);
    fireEvent.click(screen.getByRole("button", { name: "Replace my data" }));
    const group = screen.getByRole("group", { name: /Replace all your data/ });
    expect(document.activeElement).toBe(within(group).getByRole("button", { name: "Cancel" }));
    // Escape cancels
    fireEvent.keyDown(group, { key: "Escape" });
    expect(screen.queryByRole("group", { name: /Replace all your data/ })).toBeNull();
    // arm again, then choose another file: the confirmation resets
    fireEvent.click(screen.getByRole("button", { name: "Replace my data" }));
    expect(screen.getByRole("group", { name: /Replace all your data/ })).toBeTruthy();
    pick("two.json");
    await screen.findByText(/two\.json/);
    expect(screen.queryByRole("group", { name: /Replace all your data/ })).toBeNull();
    expect(sendEnvelope).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Replace my data" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: /Replace all your data/ })).getByRole("button", {
        name: "Confirm",
      }),
    );
    await waitFor(() =>
      expect(sendEnvelope).toHaveBeenCalledWith("backup.import", { file: data, mode: "replace" }),
    );
  });

  it("a file that is not JSON is refused without calling the worker", async () => {
    renderData();
    chooseFile(new File(["not json"], "x.json"));
    await screen.findByRole("alert");
    expect(sendEnvelope).not.toHaveBeenCalled();
  });
});

describe("Options › Data: save all workspaces as bookmark folders", () => {
  it("requests the permission in the click and reports the saved total", async () => {
    const created: Array<{ parentId?: string; title: string; url?: string }> = [];
    let n = 100;
    const request = vi.fn(async () => true);
    vi.stubGlobal("chrome", {
      runtime: { getURL: (p: string) => `chrome-extension://x${p}` },
      storage: {
        local: {
          getBytesInUse: async () => 1,
          get: async (k: unknown) => {
            if (k === "ws:index") return { "ws:index": ["a"] };
            return {
              "ws:meta:a": { id: "a", name: "Alpha", kind: "named", resources: [] },
              "ws:tabs:a": { tabs: [{ id: "1", url: "https://a.test/", title: "A", index: 0 }] },
            };
          },
        },
        onChanged: { addListener: () => {}, removeListener: () => {} },
      },
      permissions: {
        contains: async () => false,
        request,
        onRemoved: { addListener: () => {}, removeListener: () => {} },
        onAdded: { addListener: () => {}, removeListener: () => {} },
      },
      bookmarks: {
        getTree: async () => [
          {
            id: "0",
            title: "",
            children: [
              { id: "1", title: "Bar" },
              { id: "2", title: "Other" },
            ],
          },
        ],
        getChildren: async () => [],
        create: async (b: { parentId?: string; title: string; url?: string }) => {
          created.push(b);
          return { id: String(n++), title: b.title };
        },
      },
    });
    renderData();
    fireEvent.click(
      screen.getByRole("button", { name: "Save all workspaces as bookmark folders" }),
    );
    expect(request).toHaveBeenCalledTimes(1);
    await screen.findByText("Saved 1 bookmark to Tabitat/Alpha");
    expect(created.map((c) => c.title)).toEqual(["Tabitat", "Alpha", "A"]);
  });
});

describe("Options › Data: delete group", () => {
  it("delete all workspaces: confirm shows the count, then calls workspace.deleteAll", async () => {
    stubChrome({ "ws:index": ["a", "b", "c"] });
    send.mockResolvedValue({ workspaces: 3 });
    renderData();
    const btn = (await screen.findByRole("button", {
      name: "Delete all workspaces",
    })) as HTMLButtonElement;
    await waitFor(() => expect(btn.disabled).toBe(false));
    fireEvent.click(btn);
    const group = screen.getByRole("group", { name: /^Move all/ });
    expect(within(group).getByText(/^Move all 3 workspaces to the trash\?/)).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole("button", { name: "Confirm" }));
    await screen.findByText("Moved 3 workspaces to the trash.");
    expect(send).toHaveBeenCalledWith("workspace.deleteAll", {});
  });

  it("erase all data: confirm, then data.eraseAll and the IndexedDB deletion", async () => {
    send.mockResolvedValue(null);
    deleteDatabase.mockResolvedValue(undefined);
    renderData();
    fireEvent.click(screen.getByRole("button", { name: "Erase all data" }));
    const group = screen.getByRole("group", { name: /^Erase everything/ });
    expect(within(group).getByText(/This cannot be undone\. Export a backup first\./)).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole("button", { name: "Confirm" }));
    await screen.findByText("All Tabitat data on this device was erased.");
    expect(send).toHaveBeenCalledWith("data.eraseAll", {});
    expect(deleteDatabase).toHaveBeenCalledTimes(1);
  });

  it("erase all data: a failed IndexedDB deletion is reported after the erase (Gemini test gap)", async () => {
    send.mockResolvedValue(null);
    deleteDatabase.mockRejectedValue(new Error("blocked"));
    renderData();
    fireEvent.click(screen.getByRole("button", { name: "Erase all data" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: /^Erase everything/ })).getByRole("button", {
        name: "Confirm",
      }),
    );
    await screen.findByText(/Data was erased, but the wallpaper image could not be removed/);
    expect(send).toHaveBeenCalledWith("data.eraseAll", {});
  });

  it("erase all data: a refused command shows the error and keeps IndexedDB", async () => {
    send.mockRejectedValue(new Error("busy"));
    renderData();
    fireEvent.click(screen.getByRole("button", { name: "Erase all data" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: /^Erase everything/ })).getByRole("button", {
        name: "Confirm",
      }),
    );
    await screen.findByRole("alert");
    expect(deleteDatabase).not.toHaveBeenCalled();
  });
});
