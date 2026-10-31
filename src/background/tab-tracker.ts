/**
 * TabTracker (ARCHITECTURE §5.4): auto-saves each window into its active workspace.
 * Events -> markDirty(window) -> 750 ms in-worker debounce (+ durable `dirty:<id>` marker for a
 * killed worker) -> snapshot. Removals flush immediately. Windows with a switch op are skipped
 * (I4). A window without an active workspace gets an implicit Unsorted workspace.
 *
 * Every tab/group event also updates a last-known copy of the window (`lk:<windowId>` in
 * storage.session). When a window closes it can no longer be queried, so `windows.onRemoved`
 * snapshots that copy: changes made within the debounce window before a close are not lost.
 */

import type { ClosedTab, WindowState, WorkspaceMeta, WorkspaceTabs } from "../core/model/types";
import { isTentative, Keys, LIMITS, PROVISIONAL_MS } from "../core/model/types";
import { type SnapshotOptions, snapshotWindow } from "../core/ops/snapshot";
import type { LiveGroup, LiveTab, LiveWindow } from "../core/ops/types";
import {
  captureUrl,
  classifyUrl,
  isBlankPageUrl,
  parsePlaceholderUrl,
  sanitizeFavIconUrl,
  unwrapUrl,
} from "../core/ops/url";
import type { TabChangeInfo, TabRemoveInfo, Unsubscribe } from "../platform/events";
import { type BgContext, localized } from "./context";
import { BG_PREFIX, BgKeys, type LastKnownWindow, type UnsortedSweep } from "./keys";
import { Lane } from "./lanes";
import type { ReadyState } from "./ready";
import { matchLateWindow, ownedWorkspaceIds } from "./reconciler";

export interface TrackerDeps {
  /** Init barrier; a degraded worker does not track (it must not write). */
  ready(): Promise<ReadyState | undefined>;
  isLocked(windowId: number): Promise<boolean>;
  wasClosedBySwitch(tabId: number, windowId: number): boolean | Promise<boolean>;
  onTabReplaced?(added: number, removed: number): Promise<void>;
  /** A tab a switch closed was removed; `known` is its last-known state. */
  onSwitchClosedTab?(tabId: number, windowId: number, known: LiveTab): Promise<void>;
  /** A window closed while a switch op existed for it. */
  onOrphanedOp?(windowId: number): Promise<void>;
  onWindowGone?(windowId: number): Promise<void>;
  onActivated?(tabId: number, windowId: number): Promise<void>;
  /** Storage-only session generation, before a late similarity match (matchLateWindow). */
  takeStorageGeneration?(): Promise<unknown>;
  /** A late window was matched to a workspace (re-check `recovery:hint`; never throws here). */
  onLateMatch?(): Promise<unknown>;
  debounceMs?: number;
  maxWaitMs?: number;
}

interface Pending {
  timer: ReturnType<typeof setTimeout>;
  first: number;
}

interface LkWindow {
  tabs: Map<number, LiveTab>;
  groups: Map<number, LiveGroup>;
}

const SNAPSHOT_FIELDS: ReadonlyArray<keyof TabChangeInfo> = [
  "url",
  "title",
  "pinned",
  "groupId",
  "favIconUrl",
];

/** Recently-closed entries are not worth keeping for these. */
const BORING = /^(chrome|edge|brave):\/\/newtab\/?$|^about:blank$/;

/** How long after a context reset unclaimed Unsorted workspaces wait before the sweep (F4). */
export const UNSORTED_SWEEP_GRACE_MS = PROVISIONAL_MS;

export const flushLanes = (windowId: number): string[] => [Lane.window(windowId), Lane.wsIndex];

/** The minimal LiveTab kept in the last-known map (favicon sanitized). */
function minimalTab(t: LiveTab): LiveTab {
  const out: LiveTab = {
    id: t.id,
    windowId: t.windowId,
    url: t.url,
    title: t.title,
    index: t.index,
    pinned: t.pinned,
    active: t.active,
    groupId: t.groupId,
    discarded: t.discarded,
    audible: false,
  };
  // Same favicon policy as saved records: no data: (or other disallowed) URLs in the cache.
  const favIconUrl = sanitizeFavIconUrl(t.favIconUrl);
  if (favIconUrl) out.favIconUrl = favIconUrl;
  if (t.pendingUrl) out.pendingUrl = t.pendingUrl;
  if (t.status) out.status = t.status;
  return out;
}

export class TabTracker {
  private readonly pending = new Map<number, Pending>();
  /** Windows whose durable dirty marker is written; value = mark counter. */
  private readonly dirty = new Map<number, number>();
  /** Last-known tabs/groups per window (mirrored to storage.session `lk:<windowId>`). */
  private readonly lk = new Map<number, LkWindow>();
  private readonly lkDirty = new Set<number>();
  /**
   * Tabs a previous worker knew that were gone when this worker started (their removal event
   * may still be on its way): looked up for recently-closed entries.
   */
  private readonly ghosts = new Map<number, LiveTab>();
  /**
   * Tabs a command took out of their window's workspace and is about to close (tabId ->
   * windowId; `forgetTab`): kept out of the last-known copy until their removal arrives, so a
   * closing window's snapshot does not save them back into the source workspace.
   */
  private readonly forgotten = new Map<number, number>();
  /** Windows that forgetTab left without any known tab: their close snapshot is empty. */
  private readonly forgotEmpty = new Set<number>();
  private lkWriting: Promise<void> | null = null;
  private readonly subs: Unsubscribe[] = [];
  private closedChain: Promise<void> = Promise.resolve();
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;

  constructor(
    private readonly ctx: BgContext,
    private readonly deps: TrackerDeps,
  ) {
    this.debounceMs = deps.debounceMs ?? 750;
    this.maxWaitMs = deps.maxWaitMs ?? 5_000;
  }

  /** Registers event listeners synchronously (MV3 top-level rule). */
  start(): void {
    const ev = this.ctx.ports.events;
    const guard =
      <A extends unknown[]>(fn: (...a: A) => Promise<void>, pre?: (...a: A) => void) =>
      (...a: A) => {
        // `pre` runs synchronously in the listener, before any await or debounce: the
        // last-known copy must already hold an event's state when a later event (a removal)
        // is handled.
        try {
          pre?.(...a);
        } catch (e) {
          this.ctx.log.warn("[tabitat] tracker pre-handler failed", e);
        }
        void (async () => {
          const st = await this.deps.ready();
          if (st?.degraded) return; // init failed: never write on an unknown state
          await fn(...a);
        })().catch((e) => this.ctx.log.error("[tabitat] tracker event failed", e));
      };
    this.subs.push(
      ev.onTabCreated(
        guard(
          async (tab: LiveTab) => this.markDirty(tab.windowId),
          (tab: LiveTab) => this.lkUpsert(tab, true),
        ),
      ),
      ev.onTabUpdated(
        guard(
          async (_id: number, change: TabChangeInfo, tab: LiveTab) => {
            const pendingNav = change.status === "loading" && tab.pendingUrl !== undefined;
            if (pendingNav || SNAPSHOT_FIELDS.some((f) => change[f] !== undefined)) {
              this.markDirty(tab.windowId);
            }
          },
          (_id: number, _change: TabChangeInfo, tab: LiveTab) => this.lkUpsert(tab, false),
        ),
      ),
      ev.onTabRemoved(guard((id: number, info: TabRemoveInfo) => this.handleRemoved(id, info))),
      ev.onTabMoved(
        guard(async (_id: number, info: { windowId: number }) => {
          await this.refreshLk(info.windowId);
          this.markDirty(info.windowId);
        }),
      ),
      ev.onTabActivated(
        guard(async (info: { tabId: number; windowId: number }) => {
          this.lkActivate(info.windowId, info.tabId);
          this.markDirty(info.windowId);
          await this.deps.onActivated?.(info.tabId, info.windowId);
        }),
      ),
      ev.onTabAttached(
        guard(async (_id: number, info: { newWindowId: number }) => {
          await this.refreshLk(info.newWindowId);
          this.markDirty(info.newWindowId);
        }),
      ),
      ev.onTabDetached(
        guard(async (id: number, info: { oldWindowId: number }) => {
          this.lkDelete(info.oldWindowId, id);
          await this.flush(info.oldWindowId);
        }),
      ),
      ev.onTabReplaced(
        guard((added: number, removed: number) => this.handleReplaced(added, removed)),
      ),
      ev.onGroupUpdated(
        guard(async (g: LiveGroup & { windowId: number }) => {
          const w = this.lkWindow(g.windowId);
          w.groups.set(g.id, { id: g.id, title: g.title, color: g.color, collapsed: g.collapsed });
          this.scheduleLkWrite(g.windowId);
          this.markDirty(g.windowId);
        }),
      ),
      ev.onWindowRemoved(guard((id: number) => this.handleWindowRemoved(id))),
    );
  }

  stop(): void {
    for (const off of this.subs.splice(0)) off();
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }

  /**
   * Forgets every in-memory fact (pending flushes, dirty marks, last-known copies, ghosts,
   * forgotten tabs): used after `data.eraseAll` wiped storage, before init re-seeds from the
   * live windows. Listeners stay registered. The caller holds the global lane.
   */
  reset(): void {
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    this.dirty.clear();
    this.lk.clear();
    this.lkDirty.clear();
    this.ghosts.clear();
    this.forgotten.clear();
    this.forgotEmpty.clear();
  }

  /**
   * A command (tabs.moveToWorkspace) saved `tabId` into another workspace and is about to close
   * it: the tab leaves the last-known copy of `windowId` now, and a removal of it is not a
   * "recently closed" tab. When it was the window's last tab, the window's close snapshots an
   * empty window (the source workspace ends up without it). The caller holds window:<windowId>.
   */
  forgetTab(windowId: number, tabId: number): void {
    this.forgotten.set(tabId, windowId);
    this.lkDelete(windowId, tabId);
    if ((this.lk.get(windowId)?.tabs.size ?? 0) === 0) this.forgotEmpty.add(windowId);
  }

  /** Undoes forgetTab (the tab could not be closed after all). */
  unforgetTab(windowId: number, tabId: number): void {
    if (this.forgotten.get(tabId) !== windowId) return;
    this.forgotten.delete(tabId);
    this.forgotEmpty.delete(windowId);
    this.markDirty(windowId);
  }

  /** Replaces the last-known copy of each window (init: from windows.getAll; snapshots). */
  seed(windows: readonly LiveWindow[]): void {
    for (const w of windows) {
      const entry: LkWindow = { tabs: new Map(), groups: new Map() };
      for (const t of w.tabs) if (!this.forgotten.has(t.id)) entry.tabs.set(t.id, minimalTab(t));
      if (entry.tabs.size > 0) this.forgotEmpty.delete(w.id);
      for (const g of w.groups) entry.groups.set(g.id, { ...g });
      this.lk.set(w.id, entry);
      this.scheduleLkWrite(w.id);
    }
  }

  /**
   * Init, before `seed`: keeps what the previous worker knew about tabs that are already gone
   * (a removal that woke this worker is processed after init has re-seeded from the live state).
   */
  async adoptSessionCache(windows: readonly LiveWindow[]): Promise<void> {
    const liveTabs = new Set(windows.flatMap((w) => w.tabs.map((t) => t.id)));
    for (const w of windows) {
      try {
        const cached = await this.ctx.ports.session.get<LastKnownWindow>(BgKeys.lk(w.id));
        for (const t of cached?.tabs ?? []) if (!liveTabs.has(t.id)) this.ghosts.set(t.id, t);
      } catch {
        // cache unavailable: nothing to adopt
      }
    }
  }

  /**
   * Windows this worker never saw close: a last-known copy exists in storage.session but the
   * window is not live (the worker was dead when it closed; its close event may still be on its
   * way). Init handles them before reconciliation prunes their windows:* records.
   */
  async closedWhileAway(live: ReadonlySet<number>): Promise<number[]> {
    try {
      return Object.keys(await this.ctx.ports.session.getAll())
        .filter((k) => k.startsWith(BG_PREFIX.lk))
        .map((k) => Number(k.slice(BG_PREFIX.lk.length)))
        .filter((id) => Number.isInteger(id) && !live.has(id));
    } catch {
      return [];
    }
  }

  /** Resolves once every pending last-known write has been issued (tests, diagnostics). */
  async lkSettled(): Promise<void> {
    while (this.lkWriting) await this.lkWriting;
  }

  isDirty(windowId: number): boolean {
    return this.dirty.has(windowId) || this.pending.has(windowId);
  }

  dirtyWindows(): number[] {
    return [...new Set([...this.dirty.keys(), ...this.pending.keys()])];
  }

  /** Debounced snapshot request. Writes the durable `dirty:<id>` marker on the first mark. */
  markDirty(windowId: number): void {
    const now = Date.now();
    const prev = this.pending.get(windowId);
    if (prev) clearTimeout(prev.timer);
    const first = prev?.first ?? now;
    const wait = Math.max(0, Math.min(this.debounceMs, first + this.maxWaitMs - now));
    const timer = setTimeout(() => {
      void this.flush(windowId).catch((e) => this.ctx.log.error("[tabitat] flush failed", e));
    }, wait);
    this.pending.set(windowId, { timer, first });
    const count = this.dirty.get(windowId);
    this.dirty.set(windowId, (count ?? 0) + 1);
    if (count === undefined) {
      void this.ctx.repo
        .setMany({ [Keys.dirty(windowId)]: this.ctx.ports.now() })
        .catch((e) => this.ctx.log.warn("[tabitat] dirty marker failed", e));
    }
  }

  /**
   * Snapshots a window now (in its lanes; `unlaned` when the caller already holds the global
   * lane). Clears the dirty marker unless re-marked meanwhile.
   */
  async flush(windowId: number, opts: { unlaned?: boolean } = {}): Promise<void> {
    const p = this.pending.get(windowId);
    if (p) {
      clearTimeout(p.timer);
      this.pending.delete(windowId);
    }
    const mark = this.dirty.get(windowId);
    const res = opts.unlaned
      ? await this.snapshotNow(windowId)
      : await this.ctx.lanes.run(flushLanes(windowId), () => this.snapshotNow(windowId));
    if (this.dirty.get(windowId) === mark && !this.pending.has(windowId)) {
      this.dirty.delete(windowId);
      // A window that is gone is handled by windows.onRemoved / reconcile, not here.
      if (res !== "locked") await this.ctx.repo.remove(Keys.dirty(windowId));
    }
  }

  /**
   * Flushes every dirty window: those marked in this worker AND every durable `dirty:<id>`
   * marker in storage.local (a previous worker's leftovers; alarm `flush-dirty`). Markers of
   * windows that no longer exist are removed.
   */
  async flushAll(): Promise<void> {
    const durable = Object.keys(await this.ctx.repo.listRaw("dirty:"))
      .map((k) => Number(k.slice("dirty:".length)))
      .filter((id) => Number.isInteger(id));
    const live = new Set((await this.ctx.ports.windows.getAll()).map((w) => w.id));
    const stale = durable.filter((id) => !live.has(id) && !this.lk.has(id));
    if (stale.length > 0) await this.ctx.repo.remove(stale.map((id) => Keys.dirty(id)));
    const ids = new Set([...this.dirtyWindows(), ...durable.filter((id) => live.has(id))]);
    for (const id of ids) {
      await this.flush(id).catch((e) => this.ctx.log.error("[tabitat] flush failed", id, e));
    }
  }

  /**
   * Snapshot options for a window whose active workspace is `wsId` (named): placeholders of
   * another workspace that are still saved there belong to an interrupted switch and are not
   * absorbed.
   */
  private async snapshotOptsFor(
    win: LiveWindow,
    wsId: string | null,
    meta: WorkspaceMeta | null,
  ): Promise<SnapshotOptions> {
    const opts = this.ctx.snapshotOptions();
    if (wsId === null || meta?.kind !== "named") return opts;
    const foreign = new Set<string>();
    for (const t of win.tabs) {
      const ph = parsePlaceholderUrl(captureUrl(t), this.ctx.placeholderBase);
      if (ph && ph.w !== wsId) foreign.add(ph.w);
    }
    if (foreign.size === 0) return opts;
    const saved = new Map<string, Set<string>>();
    for (const w of foreign) {
      const tabs = await this.ctx.repo.getWorkspaceTabs(w).catch(() => null);
      saved.set(w, new Set(tabs?.tabs.map((t) => t.id) ?? []));
    }
    return {
      ...opts,
      excludeForeignPlaceholders: {
        activeWorkspaceId: wsId,
        isSavedElsewhere: (w, s) => saved.get(w)?.has(s) === true,
      },
    };
  }

  /**
   * The snapshot itself. Caller holds lanes window:<id> + key:ws:index.
   * Returns what happened (for tests/diagnostics).
   */
  async snapshotNow(
    windowId: number,
  ): Promise<"locked" | "gone" | "empty" | "created" | "same" | "written"> {
    const { repo, ports } = this.ctx;
    if (await this.deps.isLocked(windowId)) return "locked";
    const win = await this.ctx.getWindow(windowId);
    if (!win) return "gone";
    this.seed([win]);
    let state = await repo.getWindowState(windowId);
    // No record at all: a window that appeared after init (a late browser restore). Try the
    // reconciler's matching first; only an unmatched window gets a new Unsorted workspace.
    if (state === null) state = await this.matchLate(win);
    let wsId = state?.activeWorkspaceId ?? null;
    let prev: WorkspaceTabs | null = null;
    let meta: WorkspaceMeta | null = null;
    if (wsId !== null) {
      const ws = await repo.getWorkspace(wsId);
      if (ws) {
        prev = ws.tabs;
        meta = ws.meta;
      } else wsId = null;
    }
    const snap = snapshotWindow(win, prev, await this.snapshotOptsFor(win, wsId, meta));
    if (wsId === null) {
      if (snap.tabs.length === 0) return "empty";
      await this.ctx.createUnsorted(windowId, snap);
      return "created";
    }
    const writes: Record<string, unknown> = {};
    let expired = false;
    if (isTentative(state)) {
      // Provisional (heuristic) match: the pre-reconciliation tabs stay under ws:prev:<id>.
      if (prev && !(await repo.getWorkspacePrev(wsId))) {
        writes[Keys.wsPrev(wsId)] = { tabs: prev, savedAt: ports.now() };
      }
      if (ports.now() - (state?.provisionalAt ?? 0) >= PROVISIONAL_MS) {
        writes[Keys.window(windowId)] = {
          activeWorkspaceId: wsId,
          sessionEpoch: state?.sessionEpoch ?? this.ctx.epoch,
        } satisfies WindowState;
        expired = true;
      }
    }
    if (snap !== prev) writes[Keys.wsTabs(wsId)] = snap;
    if (expired) delete writes[Keys.wsPrev(wsId)];
    if (Object.keys(writes).length === 0) return "same";
    await repo.setMany(writes);
    // The provisional window is over: the pre-reconciliation copy is released.
    if (expired) await repo.remove(Keys.wsPrev(wsId));
    return snap === prev ? "same" : "written";
  }

  /** matchLateWindow, never throwing (a failed match only means a new Unsorted workspace). */
  private async matchLate(win: LiveWindow): Promise<WindowState | null> {
    try {
      const deps = this.deps.takeStorageGeneration
        ? { takeStorageGeneration: this.deps.takeStorageGeneration }
        : {};
      const state = await matchLateWindow(this.ctx, win, deps);
      if (state && this.deps.onLateMatch) {
        await this.deps
          .onLateMatch()
          .catch((e) => this.ctx.log.warn("[tabitat] recovery hint re-check failed", e));
      }
      return state;
    } catch (e) {
      this.ctx.log.warn("[tabitat] late window match failed", e);
      return null;
    }
  }

  // ------------------------------------------------------------------ last-known windows

  private lkWindow(windowId: number): LkWindow {
    let w = this.lk.get(windowId);
    if (!w) {
      w = { tabs: new Map(), groups: new Map() };
      this.lk.set(windowId, w);
    }
    return w;
  }

  private lkUpsert(tab: LiveTab, created: boolean): void {
    if (this.forgotten.has(tab.id)) return;
    this.forgotEmpty.delete(tab.windowId);
    const w = this.lkWindow(tab.windowId);
    if (created) {
      for (const t of w.tabs.values()) if (t.index >= tab.index) t.index++;
    }
    w.tabs.set(tab.id, minimalTab(tab));
    this.scheduleLkWrite(tab.windowId);
  }

  private lkDelete(windowId: number, tabId: number): void {
    const w = this.lk.get(windowId);
    const gone = w?.tabs.get(tabId);
    if (!w || !gone) return;
    w.tabs.delete(tabId);
    for (const t of w.tabs.values()) if (t.index > gone.index) t.index--;
    this.scheduleLkWrite(windowId);
  }

  private lkActivate(windowId: number, tabId: number): void {
    const w = this.lk.get(windowId);
    if (!w) return;
    for (const t of w.tabs.values()) t.active = t.id === tabId;
    this.scheduleLkWrite(windowId);
  }

  /** Re-reads a window (moves/attaches change indices we are not told about). */
  private async refreshLk(windowId: number): Promise<void> {
    const win = await this.ctx.getWindow(windowId).catch(() => null);
    if (win) this.seed([win]);
  }

  private scheduleLkWrite(windowId: number): void {
    this.lkDirty.add(windowId);
    if (!this.lkWriting) {
      this.lkWriting = this.drainLk().finally(() => {
        this.lkWriting = null;
      });
    }
  }

  /** Coalesced storage.session writes of the last-known map (in event order per window). */
  private async drainLk(): Promise<void> {
    while (this.lkDirty.size > 0) {
      const items: Record<string, unknown> = {};
      for (const id of [...this.lkDirty]) {
        this.lkDirty.delete(id);
        const w = this.lk.get(id);
        if (w) items[BgKeys.lk(id)] = this.lkValue(w);
      }
      if (Object.keys(items).length === 0) continue;
      await this.ctx.ports.session
        .set(items)
        .catch((e) => this.ctx.log.warn("[tabitat] last-known cache", e));
    }
  }

  private lkValue(w: LkWindow): LastKnownWindow {
    return {
      tabs: [...w.tabs.values()].sort((a, b) => a.index - b.index),
      groups: [...w.groups.values()],
    };
  }

  /** The window's last-known state: this worker's copy, else storage.session (worker restart). */
  private async lastKnownWindow(windowId: number): Promise<LiveWindow | null> {
    const mem = this.lk.get(windowId);
    if (mem && mem.tabs.size > 0) return { id: windowId, ...this.lkValue(mem) };
    try {
      const cached = await this.ctx.ports.session.get<LastKnownWindow>(BgKeys.lk(windowId));
      const tabs = Array.isArray(cached?.tabs)
        ? cached.tabs.filter((t) => !this.forgotten.has(t.id))
        : [];
      if (tabs.length > 0) return { id: windowId, tabs, groups: cached?.groups ?? [] };
    } catch {
      // fall through
    }
    // Known empty (its last tab was forgotten), not unknown.
    if (this.forgotEmpty.has(windowId)) return { id: windowId, tabs: [], groups: [] };
    return null;
  }

  private async lookup(tabId: number, windowId: number): Promise<LiveTab | null> {
    const mem = this.lk.get(windowId)?.tabs.get(tabId) ?? this.ghosts.get(tabId);
    if (mem) {
      this.ghosts.delete(tabId);
      return mem;
    }
    return (await this.lastKnownWindow(windowId))?.tabs.find((t) => t.id === tabId) ?? null;
  }

  // ------------------------------------------------------------------ handlers

  private async handleRemoved(tabId: number, info: TabRemoveInfo): Promise<void> {
    if (info.isWindowClosing) {
      // No debounce: windows.onRemoved snapshots the last-known copy (kept as it is) right away.
      const p = this.pending.get(info.windowId);
      if (p) clearTimeout(p.timer);
      this.pending.delete(info.windowId);
      return;
    }
    if (this.forgotten.delete(tabId)) {
      // Moved into another workspace (forgetTab), not closed: no recently-closed entry.
      this.lkDelete(info.windowId, tabId);
      this.ghosts.delete(tabId);
      await this.flush(info.windowId);
      return;
    }
    const known = await this.lookup(tabId, info.windowId);
    this.lkDelete(info.windowId, tabId);
    if (await this.deps.wasClosedBySwitch(tabId, info.windowId)) {
      // The switch saved this tab before closing it; a navigation that landed after that check
      // is in the last-known copy.
      if (known) await this.deps.onSwitchClosedTab?.(tabId, info.windowId, known);
      return;
    }
    if (await this.deps.isLocked(info.windowId)) return;
    if (known) {
      const state = await this.ctx.repo.getWindowState(info.windowId);
      await this.recordClosed([this.closedEntry(known, state?.activeWorkspaceId ?? undefined)]);
    }
    await this.flush(info.windowId);
  }

  private async handleReplaced(added: number, removed: number): Promise<void> {
    for (const [windowId, w] of this.lk) {
      const t = w.tabs.get(removed);
      if (!t) continue;
      w.tabs.delete(removed);
      w.tabs.set(added, { ...t, id: added, discarded: true });
      this.scheduleLkWrite(windowId);
    }
    await this.deps.onTabReplaced?.(added, removed);
    const tab = await this.ctx.ports.tabs.get(added);
    if (tab) this.markDirty(tab.windowId);
  }

  /**
   * Window closed. Its last-known contents (it can no longer be queried) are snapshotted into
   * its workspace: a named workspace keeps them (closed, not deleted); an Unsorted workspace's
   * tabs go to recently closed and the workspace to the trash, or, when it holds nothing worth
   * restoring, it is deleted without a trash entry. `unlaned`: the caller holds the global lane.
   */
  async handleWindowRemoved(windowId: number, opts: { unlaned?: boolean } = {}): Promise<void> {
    const p = this.pending.get(windowId);
    if (p) clearTimeout(p.timer);
    this.pending.delete(windowId);
    this.dirty.delete(windowId);
    const last = await this.lastKnownWindow(windowId);
    this.lk.delete(windowId);
    this.lkDirty.delete(windowId);
    this.forgotEmpty.delete(windowId);
    for (const [tabId, w] of this.forgotten) if (w === windowId) this.forgotten.delete(tabId);
    const { repo, ports } = this.ctx;
    const work = async () => {
      if (await repo.getOp(windowId)) await this.deps.onOrphanedOp?.(windowId);
      const state = await repo.getWindowState(windowId);
      const removals: string[] = [Keys.window(windowId), Keys.dirty(windowId)];
      let wsId = state?.activeWorkspaceId ?? null;
      const ws = wsId !== null ? await repo.getWorkspace(wsId) : null;
      if (!ws) wsId = null;
      const snap =
        last !== null
          ? snapshotWindow(
              last,
              ws?.tabs ?? null,
              await this.snapshotOptsFor(last, wsId, ws?.meta ?? null),
            )
          : null;
      const writes: Record<string, unknown> = {};
      if (ws && wsId !== null && ws.meta.kind === "named") {
        // Never overwrite saved tabs with an empty copy, unless the window is known to have been
        // emptied (its last tab was moved to another workspace: last-known copy with no tabs).
        const knownEmpty = last !== null && last.tabs.length === 0;
        if (snap && snap !== ws.tabs && (snap.tabs.length > 0 || knownEmpty)) {
          writes[Keys.wsTabs(wsId)] = snap;
        }
      } else {
        const tabs = snap ?? ws?.tabs ?? null;
        const closedAt = ports.now();
        // Nothing worth restoring (no saved links, no tabs or only blank / unrestorable ones): the Unsorted
        // workspace is deleted outright below, without a recently-closed or trash entry.
        if (tabs && this.worthKeeping(tabs, ws?.meta)) {
          const entries = [...tabs.tabs]
            .sort((a, b) => b.index - a.index)
            .map((t) => {
              const e = this.closedEntry(
                {
                  url: t.url,
                  title: t.title,
                  ...(t.favIconUrl ? { favIconUrl: t.favIconUrl } : {}),
                },
                undefined,
              );
              e.closedAt = closedAt;
              return e;
            });
          await this.recordClosed(entries);
          // recentlyClosed is capped, so the whole set also goes to the trash (30-day retention,
          // restorable) before anything is removed: nothing is dropped silently.
          const trash = await repo.getTrash();
          trash.items.push({
            id: ports.newId(),
            kind: "workspace",
            deletedAt: closedAt,
            meta: ws?.meta ?? this.closedWindowMeta(windowId, closedAt),
            tabs,
          });
          writes[Keys.trash] = trash;
        }
        if (ws && wsId !== null) {
          writes[Keys.wsIndex] = (await repo.getWorkspaceIndex()).filter((x) => x !== wsId);
          removals.push(Keys.wsMeta(wsId), Keys.wsTabs(wsId));
        }
      }
      if (Object.keys(writes).length > 0) await repo.setMany(writes);
      await repo.remove(removals);
    };
    if (opts.unlaned) await work();
    else await this.ctx.lanes.run([...flushLanes(windowId), Lane.wsMeta, Lane.trash], work);
    await this.ctx.ports.session.remove(BgKeys.lk(windowId)).catch(() => {});
    await this.deps.onWindowGone?.(windowId);
  }

  /**
   * Anything restorable: a tab that is not blank / unrestorable, or a saved link (`tabs.park`)?
   * Else no trash entry is made.
   */
  private worthKeeping(tabs: WorkspaceTabs, meta?: WorkspaceMeta): boolean {
    if ((meta?.resources.length ?? 0) > 0) return true;
    return tabs.tabs.some(
      (t) => !isBlankPageUrl(t.url) && classifyUrl(t.url, this.ctx.classifyOptions()) !== "skip",
    );
  }

  // ------------------------------------------------------------------ post-grace housekeeping

  /**
   * Tentative (provisional / verifying) windows past PROVISIONAL_MS are flushed: the snapshot
   * ends the tentative period (and releases ws:prev) even when the window saw no tab event, so a
   * stale "Recovery available" banner does not stay. Session-generation alarm.
   */
  async expireTentative(): Promise<number[]> {
    const now = this.ctx.ports.now();
    const due = [...(await this.ctx.repo.listWindowStates())]
      .filter(([, st]) => isTentative(st) && now - (st.provisionalAt ?? 0) >= PROVISIONAL_MS)
      .map(([id]) => id);
    for (const id of due) {
      await this.flush(id).catch((e) => this.ctx.log.warn("[tabitat] tentative expiry", id, e));
    }
    return due;
  }

  /**
   * Init after a worker-context reset (browser restart, extension update), once reconciliation
   * ran: remembers the Unsorted workspaces no window claimed (storage.session, so it lasts for
   * this browser session only). After UNSORTED_SWEEP_GRACE_MS, those still unclaimed (a late
   * restored window may claim one meanwhile: matchLateWindow) go to the trash. Unsorted
   * workspaces created in this session are never swept (a window may have switched away from its
   * Unsorted on purpose).
   */
  async planUnsortedSweep(): Promise<string[]> {
    const { repo, ports } = this.ctx;
    const owned = await ownedWorkspaceIds(this.ctx.repo);
    const ids = (await repo.listWorkspaces())
      .filter((w) => w.meta.kind === "unsorted" && !owned.has(w.meta.id))
      .map((w) => w.meta.id);
    if (ids.length === 0) {
      await ports.session.remove(BgKeys.unsortedSweep);
      return [];
    }
    const plan: UnsortedSweep = { dueAt: ports.now() + UNSORTED_SWEEP_GRACE_MS, ids };
    await ports.session.set({ [BgKeys.unsortedSweep]: plan });
    return ids;
  }

  /**
   * Runs a due sweep planned by planUnsortedSweep (session-generation alarm): each planned
   * Unsorted workspace that still exists, is still Unsorted and is still owned by no window
   * moves to the trash (restorable, 30-day purge) like a closed window's; one with nothing
   * restorable is deleted outright. Its notes/todos go with the trash purge. Takes lanes
   * key:ws:index, key:ws:meta and key:trash. Returns the swept ids.
   */
  async runUnsortedSweep(): Promise<string[]> {
    const { repo, ports } = this.ctx;
    const plan = await ports.session
      .get<UnsortedSweep>(BgKeys.unsortedSweep)
      .catch(() => undefined);
    if (!plan || !Array.isArray(plan.ids) || ports.now() < plan.dueAt) return [];
    return this.ctx.lanes.run([Lane.wsIndex, Lane.wsMeta, Lane.trash], async () => {
      const owned = await ownedWorkspaceIds(this.ctx.repo);
      const swept: string[] = [];
      const trash = await repo.getTrash();
      const now = ports.now();
      let trashed = false;
      for (const id of plan.ids) {
        if (owned.has(id)) continue;
        const ws = await repo.getWorkspace(id);
        if (ws?.meta.kind !== "unsorted") continue;
        if (this.worthKeeping(ws.tabs, ws.meta)) {
          trash.items.push({
            id: ports.newId(),
            kind: "workspace",
            deletedAt: now,
            meta: ws.meta,
            tabs: ws.tabs,
          });
          trashed = true;
        }
        swept.push(id);
      }
      if (swept.length > 0) {
        const gone = new Set(swept);
        const writes: Record<string, unknown> = {
          [Keys.wsIndex]: (await repo.getWorkspaceIndex()).filter((x) => !gone.has(x)),
        };
        if (trashed) writes[Keys.trash] = trash;
        // Trash copy first, then the records (nothing is lost if the worker dies in between).
        await repo.setMany(writes);
        await repo.remove(
          swept.flatMap((id) => [Keys.wsMeta(id), Keys.wsTabs(id), Keys.wsPrev(id)]),
        );
      }
      await ports.session.remove(BgKeys.unsortedSweep);
      return swept;
    });
  }

  private closedWindowMeta(windowId: number, now: number): WorkspaceMeta {
    return {
      id: this.ctx.ports.newId(),
      name: localized(
        this.ctx.ports.runtime,
        "closedWindowName",
        String(windowId),
        `Closed window ${windowId}`,
      ),
      color: "grey",
      kind: "unsorted",
      resources: [],
      createdAt: now,
      updatedAt: now,
      rev: 1,
    };
  }

  private closedEntry(
    known: { url: string; title: string; favIconUrl?: string; pendingUrl?: string },
    workspaceId: string | undefined,
  ): ClosedTab {
    const raw = captureUrl(known);
    const ph = parsePlaceholderUrl(raw, this.ctx.placeholderBase);
    const entry: ClosedTab = {
      id: this.ctx.ports.newId(),
      url: unwrapUrl(raw, this.ctx.placeholderBase),
      title: ph ? ph.t || known.title : known.title,
      closedAt: this.ctx.ports.now(),
    };
    const favIconUrl = ph ? undefined : sanitizeFavIconUrl(known.favIconUrl);
    if (favIconUrl) entry.favIconUrl = favIconUrl;
    if (workspaceId) entry.workspaceId = workspaceId;
    return entry;
  }

  /** Prepends to recentlyClosed (newest first, capped). Serialized within this worker. */
  recordClosed(entries: ClosedTab[]): Promise<void> {
    const keep = entries.filter(
      (e) =>
        e.url !== "" &&
        !BORING.test(e.url) &&
        classifyUrl(e.url, this.ctx.classifyOptions()) !== "skip",
    );
    if (keep.length === 0) return Promise.resolve();
    const run = this.closedChain.then(async () => {
      const list = await this.ctx.repo.getRecentlyClosed();
      const next = [...keep, ...list].slice(0, LIMITS.recentlyClosed);
      await this.ctx.repo.setMany({ [Keys.recentlyClosed]: next });
    });
    this.closedChain = run.catch(() => {});
    return run;
  }
}
