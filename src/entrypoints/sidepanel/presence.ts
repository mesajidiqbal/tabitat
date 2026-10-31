/**
 * Side panel presence: keeps a long-lived port to the worker so the "toggle-side-panel" command
 * can close the panel (only the page can close itself). Reconnects when the worker restarts.
 */
export const SIDEPANEL_PORT_NAME = "tabitat:sidepanel";
const RECONNECT_MS = 500;

export interface PresenceDeps {
  connect(name: string): chrome.runtime.Port;
  currentWindowId(): Promise<number | undefined>;
  close(): void;
  setTimeout(fn: () => void, ms: number): unknown;
}

const chromeDeps = (): PresenceDeps => ({
  connect: (name) => chrome.runtime.connect({ name }),
  currentWindowId: async () => (await chrome.windows.getCurrent()).id,
  close: () => window.close(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
});

export function startSidePanelPresence(deps: PresenceDeps = chromeDeps()): void {
  const connect = (): void => {
    let port: chrome.runtime.Port;
    try {
      port = deps.connect(SIDEPANEL_PORT_NAME);
    } catch {
      deps.setTimeout(connect, RECONNECT_MS);
      return;
    }
    port.onMessage.addListener((msg: unknown) => {
      if ((msg as { type?: unknown } | null)?.type === "close") deps.close();
    });
    port.onDisconnect.addListener(() => {
      deps.setTimeout(connect, RECONNECT_MS);
    });
    void deps
      .currentWindowId()
      .then((windowId) => {
        if (windowId !== undefined) port.postMessage({ windowId });
      })
      .catch(() => {});
  };
  connect();
}
