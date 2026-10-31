import { beforeEach, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { SIDEPANEL_OPEN_KEY } from "./keys";

/**
 * C2.D: the initial storage.session read of `sidepanel:open` must not overwrite a change event
 * that arrived before it resolved, even when that event's value is an empty list.
 */
const WIN = 1;
const event = () => ({ addListener: () => {}, removeListener: () => {} });

beforeEach(() => {
  fakeBrowser.reset();
  const tabs = {
    query: () => Promise.resolve([]),
    onCreated: event(),
    onUpdated: event(),
    onRemoved: event(),
    onMoved: event(),
    onActivated: event(),
    onAttached: event(),
    onDetached: event(),
    onReplaced: event(),
  };
  vi.stubGlobal("chrome", { ...fakeBrowser, tabs, tabGroups: undefined });
  vi.stubGlobal("location", { search: `?window=${WIN}` });
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
});

async function load() {
  vi.resetModules();
  const client = await import("@/messaging/client");
  client.setTransport(async () => ({ ok: true, value: null }));
  return import("./store");
}

it("a sidepanel:open change event ([] included) wins over a slower initial read", async () => {
  await fakeBrowser.storage.session.set({ [SIDEPANEL_OPEN_KEY]: [WIN] });
  let answer: (v: Record<string, unknown>) => void = () => {};
  const get = vi
    .spyOn(fakeBrowser.storage.session, "get")
    .mockImplementationOnce((() => new Promise((r) => (answer = r))) as never);
  const { initStore, store } = await load();
  const ready = initStore();
  // The panel closes: the worker publishes [] before the initial read answers (stale [WIN]).
  await fakeBrowser.storage.session.set({ [SIDEPANEL_OPEN_KEY]: [] });
  expect(store.sidePanelOpen.value).toEqual([]);
  answer({ [SIDEPANEL_OPEN_KEY]: [WIN] });
  await ready;
  await new Promise((r) => setTimeout(r, 0));
  expect(store.sidePanelOpen.value).toEqual([]);
  get.mockRestore();
});

it("the initial read applies when no change event arrived", async () => {
  await fakeBrowser.storage.session.set({ [SIDEPANEL_OPEN_KEY]: [WIN] });
  const { initStore, store } = await load();
  await initStore();
  await vi.waitFor(() => expect(store.sidePanelOpen.value).toEqual([WIN]));
});
