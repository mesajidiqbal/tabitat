// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "@/core/model/types";
import { BookmarksSection } from "./BookmarksSection";
import { type SettingsApi, SettingsApiContext } from "./SettingsContext";

const api: SettingsApi = {
  settings: DEFAULT_SETTINGS,
  update: async () => true,
  saved: null,
  notice: null,
  error: null,
  epoch: 0,
  dismiss: () => {},
};
const renderIt = () =>
  render(
    <SettingsApiContext.Provider value={api}>
      <BookmarksSection />
    </SettingsApiContext.Provider>,
  );

type Listener = (p: { permissions?: string[] }) => void;
let removed: Listener[] = [];
let granted = true;
let removeResult = true;
let treeFails = false;

beforeEach(() => {
  removed = [];
  granted = true;
  removeResult = true;
  treeFails = false;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async () => ({}),
        set: async () => undefined,
      },
      onChanged: { addListener: () => undefined, removeListener: () => undefined },
    },
    bookmarks: {
      getTree: async () => {
        if (treeFails) throw new Error("tree boom");
        return [{ id: "0", title: "", children: [] }];
      },
    },
    permissions: {
      contains: async () => granted,
      request: async () => true,
      remove: async () => {
        if (removeResult) granted = false;
        return removeResult;
      },
      onRemoved: {
        addListener: (l: Listener) => removed.push(l),
        removeListener: () => undefined,
      },
      onAdded: { addListener: () => undefined, removeListener: () => undefined },
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const removeBtn = () => screen.findByRole("button", { name: "Remove bookmarks permission" });

describe("BookmarksSection permission removal", () => {
  it("shows the failure line when the browser keeps the permission", async () => {
    removeResult = false;
    renderIt();
    fireEvent.click(await removeBtn());
    await screen.findByText(/The browser kept the permission/);
    expect(console.warn).toHaveBeenCalled();
    expect(screen.queryByText("Bookmarks permission removed.")).toBeNull();
  });

  it("resets on a successful removal", async () => {
    renderIt();
    fireEvent.click(await removeBtn());
    await screen.findByText("Bookmarks permission removed.");
  });

  it("resets when permissions.onRemoved fires for bookmarks", async () => {
    renderIt();
    await removeBtn();
    await waitFor(() => expect(removed.length).toBeGreaterThan(0));
    removed[0]?.({ permissions: ["bookmarks"] });
    await screen.findByText("Bookmarks permission removed.");
    expect(screen.queryByRole("button", { name: "Remove bookmarks permission" })).toBeNull();
  });
});

describe("BookmarksSection load failure", () => {
  it("granted + folder load failure still offers permission removal", async () => {
    treeFails = true;
    renderIt();
    await screen.findByText(/Could not read your bookmarks/i);
    fireEvent.click(await removeBtn());
    await screen.findByText("Bookmarks permission removed.");
  });
});
