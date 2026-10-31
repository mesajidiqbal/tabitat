/**
 * Startup window reconciliation (ARCHITECTURE §5.5). Window ids change on browser restart and
 * may be reused, and a missing epoch only means "worker context reset" (browser restart OR
 * extension reload/update/disable). So:
 *  - windows:* records for ids not in windows.getAll() are pruned;
 *  - a record from another epoch whose id is live is kept only if the live window's content
 *    still matches its workspace (placeholder hint or URL similarity), else it is re-matched;
 *  - unmatched live windows are matched by placeholder hint, then URL-set similarity;
 *  - a workspace goes to at most one window (the loser becomes Unsorted = null here; TabTracker
 *    creates its Unsorted workspace lazily).
 * Heuristic assignments are tentative: a storage-only session generation is written
 * before any similarity-based assignment, the windows record gets `provisional: true` (a
 * similarity match of a new window id: "Recovery available") or `verifying: true` (a hint
 * majority, or a same-id window whose content still matches), and the workspace's
 * pre-reconciliation tabs are kept under `ws:prev:<id>` (only if none is kept yet). Nothing is
 * deleted but stale pointers.
 * After a worker-context reset (browser restart) it also maintains `recovery:hint`: windows of
 * the latest session generation that no live window accounts for.
 */

import type { SessionGeneration, WindowState } from "../core/model/types";
import { KEY_PREFIX, Keys } from "../core/model/types";
import type { LiveWindow } from "../core/ops/types";
import { captureUrl, isBlankPageUrl, parsePlaceholderUrl } from "../core/ops/url";
import {
  countUnmatchedSessionWindows,
  matchWindows,
  type WindowMatch,
} from "../core/reconcile/matcher";
import type { BgContext } from "./context";
import { BgKeys, type RecoveryHint, type UnsortedSweep } from "./keys";
import { hasOwnKey } from "./own";
import type { Repository, Workspace } from "./repository";

export interface ReconcileResult {
  matches: WindowMatch[];
  kept: number[];
  removed: number[];
}

export interface ReconcileDeps {
  /** Writes a session generation from storage alone (SessionGuard.takeFromStorage). */
  takeStorageGeneration?(): Promise<unknown>;
  /**
   * The worker context was reset (storage.session epoch missing: browser restart, or extension
   * reload/update). Enables the `recovery:hint` check.
   */
  browserRestart?: boolean;
}

/** Newest generation that has live windows (skips storage-only generations, windowId 0). */
async function latestLiveGeneration(repo: Repository): Promise<SessionGeneration | null> {
  for (const n of [...(await repo.getSessionsIndex())].reverse()) {
    const gen = await repo.getSessionGen(n);
    if (gen?.windows.some((w) => w.windowId !== 0)) return gen;
  }
  return null;
}

/** Writes `recovery:hint` when windows of `gen` went missing, else removes a stale one. */
async function updateRecoveryHint(
  ctx: BgContext,
  gen: SessionGeneration | null,
  windows: readonly LiveWindow[],
  owned: ReadonlyMap<string, number>,
): Promise<void> {
  const unmatched = gen
    ? countUnmatchedSessionWindows(gen, windows, owned, { placeholderBase: ctx.placeholderBase })
    : 0;
  if (gen && unmatched > 0) {
    const hint: RecoveryHint = {
      generation: gen.id,
      unmatchedWindows: unmatched,
      at: ctx.ports.now(),
    };
    await ctx.repo.setMany({ [BgKeys.recoveryHint]: hint });
  } else if ((await ctx.ports.local.get(BgKeys.recoveryHint)) !== undefined) {
    await ctx.repo.remove(BgKeys.recoveryHint);
  }
}

export async function reconcileWindows(
  ctx: BgContext,
  windows: readonly LiveWindow[],
  deps: ReconcileDeps = {},
): Promise<ReconcileResult> {
  const { repo, ports } = ctx;
  // Read before reconciliation may add a storage-only generation.
  let hintGen: SessionGeneration | null = null;
  if (deps.browserRestart) {
    hintGen = await latestLiveGeneration(repo).catch((e: unknown) => {
      ctx.log.warn("[tabitat] could not read the latest session generation", e);
      return null;
    });
  }
  const states = await repo.listWindowStates();
  const live = new Map(windows.map((w) => [w.id, w]));
  const valid = new Map<number, WindowState>();
  const removed: number[] = [];
  const writes: Record<string, unknown> = {};
  const owned = new Set<string>();
  const workspaces = await repo.listWorkspaces();
  const byId = new Map<string, Workspace>(workspaces.map((w) => [w.meta.id, w]));
  const matchOpts = {
    placeholderBase: ctx.placeholderBase,
    directSchemes: ctx.directSchemes,
    ownOrigin: ctx.ownOrigin,
  };
  /** Heuristic assignments (hint/similarity) made here, to be marked provisional. */
  const heuristic: WindowMatch[] = [];
  /** Live windows whose (other-epoch) record was kept because their content still matches. */
  const sameId = new Set<number>();

  for (const [id, st] of [...states].sort((a, b) => a[0] - b[0])) {
    const win = live.get(id);
    if (!win) {
      removed.push(id);
      continue;
    }
    if (st.sessionEpoch !== ctx.epoch) {
      // Same window id after a context reset: trust it only if the content still matches.
      const ws = st.activeWorkspaceId !== null ? byId.get(st.activeWorkspaceId) : undefined;
      const m = ws && !owned.has(ws.meta.id) ? matchWindows([win], [ws], matchOpts)[0] : undefined;
      if (ws && m?.workspaceId === ws.meta.id) {
        owned.add(ws.meta.id);
        valid.set(id, st);
        heuristic.push(m);
        sameId.add(id);
        continue;
      }
      removed.push(id);
      continue;
    }
    if (st.activeWorkspaceId !== null) {
      if (owned.has(st.activeWorkspaceId)) {
        ctx.log.warn("[tabitat] workspace owned by two windows; window becomes Unsorted", id);
        writes[Keys.window(id)] = { activeWorkspaceId: null, sessionEpoch: ctx.epoch };
        valid.set(id, { activeWorkspaceId: null, sessionEpoch: ctx.epoch });
        continue;
      }
      owned.add(st.activeWorkspaceId);
    }
    valid.set(id, st);
  }

  const unmatched = windows.filter((w) => !valid.has(w.id));
  const candidates = workspaces.filter((w) => !owned.has(w.meta.id));
  const matches = matchWindows(unmatched, candidates, matchOpts);
  const byWindow = new Map(matches.map((m) => [m.windowId, m]));
  for (const w of unmatched) {
    const m = byWindow.get(w.id);
    if (m?.reason === "conflict") {
      ctx.log.warn("[tabitat] reconcile conflict; window becomes Unsorted", w.id);
    }
    if (m && m.workspaceId !== null) heuristic.push(m);
    else writes[Keys.window(w.id)] = { activeWorkspaceId: null, sessionEpoch: ctx.epoch };
  }

  // Before any similarity-based ownership: make the pre-reconciliation state recoverable.
  let similarityAllowed = true;
  if (heuristic.some((m) => m.reason === "similarity")) {
    try {
      await deps.takeStorageGeneration?.();
    } catch (e) {
      similarityAllowed = false;
      ctx.log.warn("[tabitat] storage generation failed; similarity matches not applied", e);
    }
  }
  const now = ports.now();
  for (const m of heuristic) {
    const ws = m.workspaceId !== null ? byId.get(m.workspaceId) : undefined;
    if (!ws || (m.reason === "similarity" && !similarityAllowed)) {
      writes[Keys.window(m.windowId)] = { activeWorkspaceId: null, sessionEpoch: ctx.epoch };
      continue;
    }
    // Only a similarity match of a new window id raises "Recovery available" (provisional); a
    // hint majority or a same-id window whose content still matches is strong evidence: kept
    // tentative (ws:prev, released the same way) without the banner (`verifying`).
    const weak = m.reason === "similarity" && !sameId.has(m.windowId);
    writes[Keys.window(m.windowId)] = {
      activeWorkspaceId: ws.meta.id,
      sessionEpoch: ctx.epoch,
      ...(weak ? { provisional: true } : { verifying: true }),
      provisionalAt: now,
    } satisfies WindowState;
    // One-deep and written only when absent: a later heuristic assignment never overwrites
    // the version an earlier one preserved (cleared by a user switch or when the provisional
    // period ends).
    if (!(await repo.getWorkspacePrev(ws.meta.id))) {
      writes[Keys.wsPrev(ws.meta.id)] = { tabs: ws.tabs, savedAt: now };
    }
  }

  if (Object.keys(writes).length > 0) await repo.setMany(writes);
  const stale = removed
    .filter((id) => !hasOwnKey(writes, Keys.window(id)))
    .map((id) => Keys.window(id));
  // dirty markers of windows that no longer exist
  const dirty = Object.keys(await repo.listRaw(KEY_PREFIX.dirty)).filter(
    (k) => !live.has(Number(k.slice(KEY_PREFIX.dirty.length))),
  );
  if (stale.length + dirty.length > 0) await repo.remove([...stale, ...dirty]);
  if (deps.browserRestart) {
    const active = new Map<string, number>(); // workspace -> the live window it is active in
    for (const w of windows) {
      const st = (writes[Keys.window(w.id)] as WindowState | undefined) ?? valid.get(w.id);
      if (st?.activeWorkspaceId) active.set(st.activeWorkspaceId, w.id);
    }
    await updateRecoveryHint(ctx, hintGen, windows, active).catch((e: unknown) =>
      ctx.log.warn("[tabitat] recovery hint update failed", e),
    );
  }
  return {
    matches: [...heuristic, ...matches.filter((m) => m.workspaceId === null)],
    kept: [...valid.keys()],
    removed,
  };
}

/** Workspaces active in a windows:* record or part of a pending switch (never re-assigned). */
export async function ownedWorkspaceIds(repo: Repository): Promise<Set<string>> {
  const owned = new Set<string>();
  for (const st of (await repo.listWindowStates()).values()) {
    if (st.activeWorkspaceId !== null) owned.add(st.activeWorkspaceId);
  }
  for (const op of await repo.listOps()) {
    owned.add(op.to);
    if (op.from !== null) owned.add(op.from);
  }
  return owned;
}

/** Non-pinned, non-blank tabs of a window (placeholders unwrapped). */
function contentTabCount(win: LiveWindow, base: string): number {
  let n = 0;
  for (const t of win.tabs) {
    if (t.pinned) continue;
    const raw = captureUrl(t);
    const url = parsePlaceholderUrl(raw, base)?.u ?? raw;
    if (url.trim() !== "" && !isBlankPageUrl(url)) n++;
  }
  return n;
}

/**
 * A window that appeared after init with no windows:<id> record (Chrome restored it late, or
 * "Reopen closed window"): matched to an unowned workspace the way startup reconciliation does
 * (placeholder hint majority first, then URL similarity), before TabTracker would give it a new
 * Unsorted copy. A workspace active in any windows:* record or part of a pending switch is never
 * a candidate. Similarity needs at least two content tabs (one shared URL is no evidence) and a
 * storage-only generation first (`takeStorageGeneration`; when it fails, no similarity match).
 * An Unsorted workspace is a similarity candidate only while the startup sweep plan lists it
 * (an Unsorted window of the last session not yet back): an Unsorted workspace the user switched
 * away from is no window's "own" tabs, and a new window sharing a few URLs must not take it over.
 * A placeholder hint can match any unowned workspace.
 * On a match, writes the tentative windows record (+ ws:prev when absent) and returns it; else
 * null (nothing written). Caller holds window:<id> and key:ws:index (every ownership change
 * holds key:ws:index).
 */
export async function matchLateWindow(
  ctx: BgContext,
  win: LiveWindow,
  deps: Pick<ReconcileDeps, "takeStorageGeneration"> = {},
): Promise<WindowState | null> {
  const { repo, ports } = ctx;
  if (contentTabCount(win, ctx.placeholderBase) === 0) return null;
  const owned = await ownedWorkspaceIds(repo);
  const candidates = (await repo.listWorkspaces()).filter((w) => !owned.has(w.meta.id));
  if (candidates.length === 0) return null;
  const matchOpts = {
    placeholderBase: ctx.placeholderBase,
    directSchemes: ctx.directSchemes,
    ownOrigin: ctx.ownOrigin,
  };
  let m = matchWindows([win], candidates, matchOpts)[0];
  const first = candidates.find((w) => w.meta.id === m?.workspaceId);
  if (m?.reason === "similarity" && first?.meta.kind === "unsorted") {
    const plan = await ports.session
      .get<UnsortedSweep>(BgKeys.unsortedSweep)
      .catch(() => undefined);
    const planned = new Set(Array.isArray(plan?.ids) ? plan.ids : []);
    if (!planned.has(first.meta.id)) {
      const eligible = candidates.filter(
        (w) => w.meta.kind !== "unsorted" || planned.has(w.meta.id),
      );
      m = eligible.length > 0 ? matchWindows([win], eligible, matchOpts)[0] : undefined;
    }
  }
  const ws = candidates.find((w) => w.meta.id === m?.workspaceId);
  if (!m || !ws) return null;
  if (m.reason === "similarity") {
    if (contentTabCount(win, ctx.placeholderBase) < 2) return null;
    try {
      await deps.takeStorageGeneration?.();
    } catch (e) {
      ctx.log.warn("[tabitat] storage generation failed; late similarity match not applied", e);
      return null;
    }
  }
  const now = ports.now();
  const state: WindowState = {
    activeWorkspaceId: ws.meta.id,
    sessionEpoch: ctx.epoch,
    ...(m.reason === "similarity" ? { provisional: true } : { verifying: true }),
    provisionalAt: now,
  };
  const writes: Record<string, unknown> = { [Keys.window(win.id)]: state };
  if (!(await repo.getWorkspacePrev(ws.meta.id))) {
    writes[Keys.wsPrev(ws.meta.id)] = { tabs: ws.tabs, savedAt: now };
  }
  await repo.setMany(writes);
  return state;
}
