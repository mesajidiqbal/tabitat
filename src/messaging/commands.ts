/**
 * Typed RPC contract between UI surfaces and the service worker (ADR-003, §7).
 * UI calls `send("workspace.switch", {...})`; the worker's CommandRouter validates the
 * payload (valibot), runs the handler in its lane, and replies with an Envelope.
 */
import type {
  BackupFile,
  Color,
  Note,
  PomodoroState,
  QuickLink,
  SavedLink,
  SavedTab,
  Scope,
  Settings,
  SwitchOp,
  Todo,
  WorkspaceId,
  WorkspaceMeta,
} from "../core/model/types";

export type RpcErrorCode = "conflict" | "busy" | "not_found" | "invalid" | "limit" | "internal";

export type Envelope<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      code: RpcErrorCode;
      message: string;
      retryable: boolean;
      /** Optional structured detail, e.g. `{ partial: true, applied: [...] }` for an import. */
      details?: Record<string, unknown>;
    };

export interface ImportReport {
  workspaces: number;
  todos: number;
  notes: number;
  quicklinks: number;
  warnings: string[];
}

/** bookmarks import. */
export interface BookmarkEntry {
  /** Folder path from the root, e.g. ["Bookmarks bar", "Work"]. */
  path: string[];
  title: string;
  url: string;
}
export type ImportTarget =
  | { kind: "quicklinks" }
  | { kind: "workspace"; name: string; color: Color; as?: "tabs" | "links" }
  /**
   * `root`: the selected folder's path; first-level folders under it become workspaces and
   * entries directly under it go to a workspace named after it. Omitted = inferred common root.
   */
  | { kind: "workspacePerFolder"; color: Color; root?: string[]; as?: "tabs" | "links" };
export interface ImportBookmarksReport {
  added: number;
  /** Of `added`, how many were written as workspace tabs (the rest are links). */
  tabs?: number;
  skipped: number;
  workspaces: WorkspaceId[];
  warnings: string[];
}
/** HTML export result. */
export interface HtmlExport {
  html: string;
  filename: string;
}
/** settings sync status (`sync:status` in storage.local). */
export interface SyncStatus {
  enabled: boolean;
  lastPushAt?: number;
  lastPullAt?: number;
  /** Short code: too_large | quota | unavailable | invalid_remote. */
  error?: string;
}

export interface Commands {
  "workspace.create": {
    in: { name: string; color: Color; fromWindowId?: number };
    out: WorkspaceMeta;
  };
  "workspace.update": {
    in: {
      id: WorkspaceId;
      patch: Partial<Pick<WorkspaceMeta, "name" | "color" | "emoji">>;
      expectedRev?: number;
    };
    out: WorkspaceMeta;
  };
  "workspace.reorder": { in: { ids: WorkspaceId[] }; out: null };
  "workspace.delete": { in: { id: WorkspaceId }; out: { trashId: string } };
  /**
   * Moves every workspace (named and Unsorted, of every window) to the trash, like
   * `workspace.delete` does for one, and detaches all windows (they keep their tabs and become
   * Unsorted on the next tracker flush). `busy` while any switch runs. Notes and todos stay.
   */
  "workspace.deleteAll": { in: Record<string, never>; out: { workspaces: number } };
  "workspace.switch": {
    in: { windowId: number; workspaceId: WorkspaceId };
    /**
     * `possibleDuplicates`: directly created tabs (chrome://, our own pages) that may have been
     * created twice after a worker restart; both copies are left open (never auto-closed).
     */
    out: { skipped: SavedTab[]; possibleDuplicates?: SavedTab[] };
  };
  "workspace.open": { in: { workspaceId: WorkspaceId }; out: { windowId: number } };
  "workspace.next": {
    in: { windowId: number; direction: 1 | -1 };
    out: { workspaceId: WorkspaceId | null };
  };
  "link.add": { in: { workspaceId: WorkspaceId; url: string; title: string }; out: SavedLink };
  "link.remove": { in: { workspaceId: WorkspaceId; linkId: string }; out: { trashId: string } };
  "tabs.park": { in: { tabId: number; workspaceId: WorkspaceId }; out: SavedLink };
  /**
   * Moves a live tab into a workspace. Open in a live window: the tab moves to the end of that
   * window (`window`). Otherwise it is appended to the workspace's saved tabs and then closed
   * (`saved`). `invalid` for pinned tabs, the tab's own window's workspace, and (saved) blank or
   * unrestorable addresses; `busy` while a switch runs in the tab's window or on the workspace.
   */
  "tabs.moveToWorkspace": {
    in: { tabId: number; workspaceId: WorkspaceId };
    out: { moved: "window" | "saved" };
  };
  "tabs.suspendOthers": { in: { windowId: number }; out: number };
  /** Asks the side panel page of the window to close itself (a no-op when none is open). */
  "sidepanel.close": { in: { windowId: number }; out: null };
  "tabs.closeDuplicates": { in: { windowId?: number }; out: number };
  /**
   * Discards one tab now. `invalid` when the tab is active, pinned, audible, already
   * discarded, a placeholder, or not http(s); `busy` while the window has a switch op.
   */
  "tabs.suspend": { in: { tabId: number }; out: null };
  "session.restore": { in: { generation: number }; out: { windowId: number } };
  "session.snapshotNow": { in: Record<string, never>; out: { generation: number } };
  /**
   * Erases everything Tabitat stores (storage.local, storage.session), restores default
   * settings and re-runs first-run initialisation. Keeps `meta.onboardedAt`. Does not touch
   * storage.sync or the dashboard's IndexedDB (the calling page deletes that afterwards).
   * `busy` while a switch runs.
   */
  "data.eraseAll": { in: Record<string, never>; out: null };
  "backup.export": { in: Record<string, never>; out: BackupFile };
  /** Netscape-bookmark HTML of every workspace (tabs + saved links) and quick links. */
  "backup.exportHtml": { in: { stripQuery?: boolean }; out: HtmlExport };
  /** Same HTML format for one session generation (one folder per window). */
  "session.exportHtml": { in: { generation: number; stripQuery?: boolean }; out: HtmlExport };
  /** Snoozes the backup reminder banner. */
  "reminder.snooze": { in: { days: number }; out: null };
  "backup.import": { in: { file: unknown; mode: "replace" | "merge" }; out: ImportReport };
  /**
   * Record writes. `installedAt`: the `meta.installedAt` the page read its copy under; a write
   * that differs (the data was erased meanwhile) is rejected with `conflict`, so an edit queued
   * before "Erase all data" cannot recreate a record after it.
   */
  "todo.set": {
    in: { scope: Scope; items: Todo[]; expectedRev?: number; installedAt?: number };
    out: { rev: number };
  };
  "note.set": {
    in: { scope: Scope; content: string; expectedRev?: number; installedAt?: number };
    out: Note;
  };
  "quicklink.set": {
    in: { items: QuickLink[]; expectedRev?: number; installedAt?: number };
    out: { rev: number };
  };
  "settings.update": {
    in: { patch: Partial<Omit<Settings, "rev">>; expectedRev?: number };
    out: Settings;
  };
  /** One pull-then-push of settings via storage.sync. `invalid` when sync is off. */
  "settings.syncNow": { in: Record<string, never>; out: SyncStatus };
  /** Imports bookmark entries into quick links or workspaces as saved links or tabs. */
  "import.bookmarks": {
    in: { entries: BookmarkEntry[]; target: ImportTarget };
    out: ImportBookmarksReport;
  };
  "trash.restore": { in: { trashId: string }; out: null };
  "trash.purge": { in: { trashId?: string }; out: number };
  "pomodoro.start": { in: Record<string, never>; out: PomodoroState };
  "pomodoro.stop": { in: Record<string, never>; out: null };
  "pomodoro.skip": { in: Record<string, never>; out: PomodoroState | null };
  "op.status": { in: { windowId: number }; out: SwitchOp | null };
  /** Removes entries from `recovery:pending` (all when `opIds` is omitted). Returns how many. */
  "recovery.dismiss": { in: { opIds?: string[] }; out: number };
  /** Removes the `recovery:hint` record. */
  "recovery.dismissHint": { in: Record<string, never>; out: null };
  /**
   * Deletes quarantined records (`corrupt:*`) and/or the `import:failed` record. `keys` omitted
   * = every `corrupt:*` key. Any other key is rejected. Returns how many keys were removed.
   */
  "system.purgeCorrupt": { in: { keys?: string[] }; out: number };
  /** Marks the onboarding tour as done (`meta.onboardedAt`). */
  "system.onboarded": { in: Record<string, never>; out: null };
  "system.ping": {
    in: Record<string, never>;
    /** `degraded`: init failed (read-only mode, retried on the next message); `error` says why. */
    out: { epoch: string; ready: true; degraded?: boolean; error?: string };
  };
}

export type CommandType = keyof Commands;
export type CommandIn<T extends CommandType> = Commands[T]["in"];
export type CommandOut<T extends CommandType> = Commands[T]["out"];

export interface RpcRequest<T extends CommandType = CommandType> {
  kind: "tabitat.rpc";
  requestId: string;
  type: T;
  payload: CommandIn<T>;
}

export type RpcResponse<T extends CommandType = CommandType> = Envelope<CommandOut<T>>;
