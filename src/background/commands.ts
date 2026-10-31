/**
 * chrome.commands (keyboard shortcuts). UI-opening commands run synchronously inside the
 * listener, before any await, because sidePanel.open/action.openPopup need the user gesture
 * (measured on Chrome). The others go through the CommandRouter (lanes, busy, validation).
 */
import type { CommandType, Envelope } from "../messaging/commands";
import type { CommandTab, ShellPort, Unsubscribe } from "../platform/events";
import type { WindowsPort } from "../platform/types";

/** chrome.windows.WINDOW_ID_CURRENT */
const WINDOW_ID_CURRENT = -2;

export interface ShortcutDeps {
  shell: ShellPort;
  windows: Pick<WindowsPort, "get" | "lastFocused">;
  dispatch(msg: unknown): Promise<Envelope<unknown>>;
  ready(): Promise<unknown>;
  newId(): string;
  log: { warn(...a: unknown[]): void };
}

export class Shortcuts {
  /** Windows whose side panel page is connected (ShellPort.onSidePanelChange). */
  private openPanels: readonly number[] = [];

  constructor(private readonly deps: ShortcutDeps) {}

  /** Follows which windows have a connected side panel. Registers synchronously. */
  start(): Unsubscribe {
    return this.deps.shell.onSidePanelChange((ids) => {
      this.openPanels = ids;
    });
  }

  /** Synchronous entry point for chrome.commands.onCommand. Returns the async tail (tests). */
  handle(command: string, tab?: CommandTab): Promise<void> {
    const windowId = tab?.windowId ?? WINDOW_ID_CURRENT;
    switch (command) {
      case "toggle-side-panel": {
        if (tab) {
          this.deps.shell.toggleSidePanel(windowId);
          return Promise.resolve();
        }
        // No command tab: no panel port is ever registered under WINDOW_ID_CURRENT, so the
        // synchronous toggle can only open (in the current window). Opening must happen here,
        // inside the gesture: sidePanel.open is refused after an await. Closing needs no
        // gesture, so the window is resolved afterwards and a panel that was already open there
        // is closed. Only panels open before this command count: one the open above just
        // connected is left alone.
        const openBefore = new Set(this.openPanels);
        this.deps.shell.toggleSidePanel(WINDOW_ID_CURRENT);
        return this.closeInLastFocused(openBefore);
      }
      case "open-search":
        if (!this.deps.shell.openPopup()) this.deps.shell.openSidePanel(windowId);
        return Promise.resolve();
      case "next-workspace":
        return this.rpc("workspace.next", tab, (w) => ({ windowId: w, direction: 1 }));
      case "prev-workspace":
        return this.rpc("workspace.next", tab, (w) => ({ windowId: w, direction: -1 }));
      case "suspend-other-tabs":
        return this.rpc("tabs.suspendOthers", tab, (w) => ({ windowId: w }));
      default:
        return Promise.resolve();
    }
  }

  private async closeInLastFocused(openBefore: ReadonlySet<number>): Promise<void> {
    const w = await this.deps.windows.lastFocused();
    if (w !== null && openBefore.has(w)) this.deps.shell.closeSidePanel(w);
  }

  /** The tab's window when it is a normal one; else the last focused normal window (or null). */
  private async targetWindow(tab: CommandTab | undefined): Promise<number | null> {
    if (tab && (await this.deps.windows.get(tab.windowId))) return tab.windowId;
    return this.deps.windows.lastFocused();
  }

  private async rpc(
    type: CommandType,
    tab: CommandTab | undefined,
    payload: (windowId: number) => unknown,
  ): Promise<void> {
    const windowId = await this.targetWindow(tab);
    if (windowId === null) return;
    await this.deps.ready();
    const env = await this.deps.dispatch({
      kind: "tabitat.rpc",
      requestId: this.deps.newId(),
      type,
      payload: payload(windowId),
    });
    if (!env.ok) this.deps.log.warn("[tabitat] shortcut failed", type, env.code, env.message);
  }
}
