/**
 * Init barrier (ARCHITECTURE §5.2). `init` runs once per worker life; every event and message
 * handler awaits `ready()` first. A failed init is not cached forever: `ready()` then resolves
 * as degraded (read-only commands still answer, mutating ones get a retryable `internal`) and the
 * next startup event / alarm / message re-attempts init. Steps, in order:
 *  1. session epoch (storage.session; missing => worker context reset: browser restart, or
 *     extension reload/update/disable — window ids are verified, never trusted on the epoch)
 *  2. migrations (resumable: `migration:<n>` progress key, diffs written with diffSnapshots)
 *  3. resolve an interrupted import (`import:staging`) before anything else may write: replay
 *     it (revision-aware); after two failed replays it moves to `import:failed`
 *  4. op journal replay: canResume => resume, else abandon to `recovery:pending` (nothing deleted)
 *  5. window reconciliation (windows:* records, sessionEpoch; `recovery:hint` after a restart)
 *  5a. after a context reset: plan the sweep of unclaimed Unsorted workspaces (post-grace)
 *  5b. settings sync pull (best-effort; a newer remote copy is applied before alarm repair)
 *  6. alarm repair; backup reminder evaluated once
 *  7. flush windows left dirty by a killed worker
 *  8. a session generation (never from an all-empty state)
 */
import {
  applyMigrations,
  diffSnapshots,
  planMigrations,
  storedSchemaVersion,
} from "../core/model/migrations";
import type { Flavor, Settings } from "../core/model/types";
import { KEY_PREFIX, Keys } from "../core/model/types";
import type { WindowMatch } from "../core/reconcile/matcher";
import type { BackupService } from "./backup";
import { evaluateBackupReminder } from "./backup-reminder";
import type { BgContext } from "./context";
import { POMODORO_ALARM } from "./pomodoro";
import { reconcileWindows } from "./reconciler";
import type { SessionGuard } from "./session-guard";
import type { SettingsSync } from "./settings-sync";
import type { TabTracker } from "./tab-tracker";
import type { WorkspaceEngine } from "./workspace-engine";

/** Outcome of the latest init attempt. */
export type ReadyState = { degraded: false } | { degraded: true; error: string; cause: unknown };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class ReadyBarrier {
  private readonly first: Promise<ReadyState>;
  private resolveFirst: (s: ReadyState) => void = () => {};
  private current: Promise<ReadyState>;
  private started = false;
  private running = false;
  private last: ReadyState | null = null;

  constructor() {
    this.first = new Promise<ReadyState>((res) => {
      this.resolveFirst = res;
    });
    this.current = this.first;
  }

  /** Resolves (never rejects) when the current init attempt has finished. */
  ready(): Promise<ReadyState> {
    return this.current;
  }

  get isStarted(): boolean {
    return this.started;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get isDegraded(): boolean {
    return this.last?.degraded === true;
  }

  get state(): ReadyState | null {
    return this.last;
  }

  /**
   * Runs `fn` unless it already succeeded or is running; a failed attempt is retried by the next
   * call. Resolves when the attempt succeeded, rejects with its error otherwise.
   */
  run(fn: () => Promise<unknown>): Promise<void> {
    if (!this.running && (!this.started || this.isDegraded)) this.attempt(fn);
    return this.outcome();
  }

  /**
   * Runs `fn` as a new init attempt even though the last one succeeded (`data.eraseAll` re-runs
   * init over the emptied storage). Waiters of `ready()` wait for it; a failure leaves the worker
   * degraded, so the next message / alarm retries init the normal way. Rejects when it fails, or
   * at once when an attempt is already running.
   */
  rerun(fn: () => Promise<unknown>): Promise<void> {
    if (this.running) return Promise.reject(new Error("init is already running"));
    this.attempt(fn);
    return this.outcome();
  }

  private attempt(fn: () => Promise<unknown>): void {
    const retry = this.started;
    this.started = true;
    this.running = true;
    const done = fn().then(
      (): ReadyState => ({ degraded: false }),
      (e: unknown): ReadyState => ({ degraded: true, error: message(e), cause: e }),
    );
    const settled = done.then((st) => {
      this.running = false;
      this.last = st;
      this.resolveFirst(st);
      return st;
    });
    if (retry) this.current = settled;
  }

  private outcome(): Promise<void> {
    return this.current.then((st) => {
      if (st.degraded) throw st.cause;
    });
  }
}

export const ALARMS = {
  flushDirty: "flush-dirty",
  sessionGen: "session-gen",
  suspendScan: "suspend-scan",
  trashPurge: "trash-purge",
  backupReminder: "backup-reminder",
} as const;

/**
 * Creates missing alarms (and clears suspend-scan / backup-reminder when disabled). `recreate`
 * forces re-creation.
 */
export async function repairAlarms(
  ctx: BgContext,
  settings: Settings,
  recreate: readonly string[] = [],
): Promise<string[]> {
  const expected = new Map<string, number>([
    [ALARMS.flushDirty, 1],
    [ALARMS.sessionGen, Math.max(1, settings.sessions.everyMinutes)],
    [ALARMS.trashPurge, 60],
  ]);
  if (settings.suspend.enabled) expected.set(ALARMS.suspendScan, 1);
  if (settings.backupReminderDays > 0) expected.set(ALARMS.backupReminder, 1440);
  const have = new Set(await ctx.ports.alarms.getAll());
  const created: string[] = [];
  for (const [name, period] of expected) {
    if (have.has(name) && !recreate.includes(name)) continue;
    // Never below 30 s (measured on Chrome: only packaged installs clamp).
    await ctx.ports.alarms.create(name, { periodInMinutes: period, delayInMinutes: period });
    created.push(name);
  }
  // The pomodoro alarm is one-shot (armed at each phase end): a running timer whose alarm Chrome
  // dropped (update / restart) is re-armed at endsAt. An overdue endsAt fires at once; the
  // alarm handler completes overdue phases.
  if (!have.has(POMODORO_ALARM)) {
    const timer = await ctx.repo.getPomodoro().catch((e: unknown) => {
      ctx.log.warn("[tabitat] pomodoro state unreadable; alarm not repaired", e);
      return null;
    });
    if (timer) {
      await ctx.ports.alarms.create(POMODORO_ALARM, { when: timer.endsAt });
      created.push(POMODORO_ALARM);
    }
  }
  if (!settings.suspend.enabled && have.has(ALARMS.suspendScan)) {
    await ctx.ports.alarms.clear(ALARMS.suspendScan);
  }
  if (settings.backupReminderDays <= 0 && have.has(ALARMS.backupReminder)) {
    await ctx.ports.alarms.clear(ALARMS.backupReminder);
  }
  return created;
}

export interface InitDeps {
  ctx: BgContext;
  engine: WorkspaceEngine;
  tracker: TabTracker;
  sessionGuard: SessionGuard;
  backup: BackupService;
  flavor: Flavor;
  settingsSync?: SettingsSync;
  /**
   * The caller already holds the global lane (`data.eraseAll`): the steps that normally take
   * window lanes (closed-while-away snapshots, dirty flushes) run un-laned, since enqueueing on a
   * lane behind the caller's own task would never start (lanes.ts rule).
   */
  holdsGlobalLane?: boolean;
}

export interface InitReport {
  epoch: string;
  /**
   * The storage.session epoch was missing: the worker context was reset (browser restart, or
   * extension reload/update/disable). Says nothing by itself about window ids.
   */
  contextReset: boolean;
  migrated: number[];
  importReapplied: boolean;
  /** The staged import failed twice and was moved to `import:failed`. */
  importFailed: boolean;
  ops: Array<{ windowId: number; result: "resumed" | "abandoned" | "failed" }>;
  matches: WindowMatch[];
  alarmsCreated: string[];
  flushed: number[];
  generation: number | null;
  errors: string[];
}

export async function runInit(d: InitDeps): Promise<InitReport> {
  const { ctx, engine, tracker } = d;
  const { ports, repo } = ctx;
  const unlaned = d.holdsGlobalLane === true;
  const report: InitReport = {
    epoch: "",
    contextReset: false,
    migrated: [],
    importReapplied: false,
    importFailed: false,
    ops: [],
    matches: [],
    alarmsCreated: [],
    flushed: [],
    generation: null,
    errors: [],
  };
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      ctx.log.error(`[tabitat] init step "${name}" failed`, e);
      report.errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // 1. epoch (fatal: ops/reconcile depend on it)
  let epoch = await ports.session.get<string>(Keys.epoch);
  if (typeof epoch !== "string" || epoch === "") {
    epoch = ports.newId();
    await ports.session.set({ [Keys.epoch]: epoch });
    report.contextReset = true;
  }
  ctx.epoch = epoch;
  report.epoch = epoch;

  // 2. migrations (fatal: never run on data of an unknown layout)
  let snapshot = await repo.getAll();
  const from = storedSchemaVersion(snapshot);
  for (const m of planMigrations(from)) {
    await repo.setMany({ [Keys.migration(m.version)]: { startedAt: ports.now(), from } });
    const next = applyMigrations(snapshot, m.version - 1, m.version, {
      now: ports.now(),
      flavor: d.flavor,
    });
    const diff = diffSnapshots(snapshot, next);
    if (Object.keys(diff.set).length > 0) await repo.setMany(diff.set);
    if (diff.remove.length > 0) await repo.remove(diff.remove);
    await repo.remove(Keys.migration(m.version));
    snapshot = next;
    report.migrated.push(m.version);
  }

  // 3. interrupted import (fatal if it can be neither applied nor set aside: no command may
  //    write while a staged import is unresolved)
  const resolved = await d.backup.resolveStaged();
  report.importReapplied = resolved.outcome === "applied";
  report.importFailed = resolved.outcome === "failed";

  // 4. op journal
  await step("ops", async () => {
    for (const op of await repo.listOps()) {
      report.ops.push({ windowId: op.windowId, result: await engine.resumeOrAbandon(op) });
    }
  });

  // 5. windows
  let windows: Awaited<ReturnType<BgContext["getAllWindows"]>> = [];
  await step("reconcile", async () => {
    windows = await ctx.getAllWindows();
    // Windows that closed while no worker was alive: save their last-known contents first
    // (reconciliation below drops their windows:* records).
    const live = new Set(windows.map((w) => w.id));
    for (const id of await tracker.closedWhileAway(live)) {
      await tracker.handleWindowRemoved(id, { unlaned });
    }
    await tracker.adoptSessionCache(windows);
    tracker.seed(windows);
    report.matches = (
      await reconcileWindows(ctx, windows, {
        takeStorageGeneration: () => d.sessionGuard.takeFromStorage(),
        browserRestart: report.contextReset,
      })
    ).matches;
  });

  // 5a. after a context reset: Unsorted workspaces no window claimed are trashed after a grace
  //     period unless a late-restored window claims them (session-generation alarm)
  if (report.contextReset) {
    await step("unsortedSweep", async () => {
      await tracker.planUnsortedSweep();
    });
  }

  // 5b. settings sync (best-effort: never blocks startup)
  if (d.settingsSync) {
    const sync = d.settingsSync;
    await step("sync", async () => {
      await sync.pull();
    });
  }

  // 6. alarms, then the backup reminder once (best-effort; the daily alarm re-evaluates)
  await step("alarms", async () => {
    report.alarmsCreated = await repairAlarms(ctx, await repo.getSettings());
  });
  await step("backupReminder", async () => {
    await evaluateBackupReminder(ctx);
  });

  // 7. dirty windows left by a killed worker
  await step("dirty", async () => {
    const live = new Set(windows.map((w) => w.id));
    const ids = Object.keys(snapshot)
      .filter((k) => k.startsWith(KEY_PREFIX.dirty))
      .map((k) => Number(k.slice(KEY_PREFIX.dirty.length)))
      .filter((id) => live.has(id));
    for (const id of ids) {
      await tracker.flush(id, { unlaned });
      report.flushed.push(id);
    }
  });

  // 8. session generation
  await step("generation", async () => {
    // startup: a browser session restore may still be in progress, so this snapshot never
    // clears recovery:hint (later ones do once the hint's windows are back).
    report.generation = await d.sessionGuard.take({ startup: true });
  });

  return report;
}
