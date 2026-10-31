/**
 * Composition root for the service worker. `createServices(ports)` builds every service;
 * `start()` registers all event listeners synchronously (MV3 top-level rule) and `init()` runs
 * the init barrier once. Tests build it over FakeBrowser ports and re-create it after
 * `fake.killWorker()` to simulate a worker restart.
 */
import type { Flavor } from "../core/model/types";
import { Keys, PROVISIONAL_MS } from "../core/model/types";
import type { BgPorts, Unsubscribe } from "../platform/events";
import { BackupService } from "./backup";
import { evaluateBackupReminder } from "./backup-reminder";
import { Badge } from "./badge";
import { CommandRouter } from "./command-router";
import { Shortcuts } from "./commands";
import { BgContext } from "./context";
import { purgeExpiredTrash, registerHandlers, TRASH_PURGE_LANES } from "./handlers";
import { BgKeys } from "./keys";
import { Lane, LaneQueue } from "./lanes";
import { POMODORO_ALARM, PomodoroService } from "./pomodoro";
import { ALARMS, type InitReport, ReadyBarrier, type ReadyState, runInit } from "./ready";
import { type Logger, Repository } from "./repository";
import { SessionGuard } from "./session-guard";
import { SettingsSync } from "./settings-sync";
import { Suspender } from "./suspender";
import { TabTracker } from "./tab-tracker";
import { type EngineHooks, switchLanes, WorkspaceEngine } from "./workspace-engine";

export interface ServiceOptions {
  flavor?: Flavor;
  /** Internal schemes the running browser can open (platform/brand.ts). */
  directSchemes?: string[];
  debounceMs?: number;
  retryDelayMs?: number | null;
  hooks?: EngineHooks;
  log?: Logger;
}

export interface Services {
  ports: BgPorts;
  ctx: BgContext;
  repo: Repository;
  lanes: LaneQueue;
  router: CommandRouter;
  engine: WorkspaceEngine;
  tracker: TabTracker;
  sessionGuard: SessionGuard;
  backup: BackupService;
  suspender: Suspender;
  settingsSync: SettingsSync;
  pomodoro: PomodoroService;
  badge: Badge;
  shortcuts: Shortcuts;
  barrier: ReadyBarrier;
  /** Last init report (diagnostics/tests). */
  initReport: InitReport | null;
  /** Waits for the current init attempt (never rejects; may be degraded). */
  ready(): Promise<ReadyState>;
  /** Like ready(), but first re-attempts a failed init (messages, alarms, startup). */
  readyOrRetry(): Promise<ReadyState>;
  /**
   * Re-runs the init steps over the current storage (after `data.eraseAll`): epoch, migrations,
   * reconciliation of live windows, alarms. Caller holds the global lane (init then takes no
   * lanes). It is an attempt of the init barrier: `ready()` waits for it, and a failure leaves
   * the worker degraded, so the next message / alarm retries init. Rejects when it fails.
   */
  reinit(): Promise<void>;
  /** Registers listeners (synchronously). */
  start(): void;
  /** Runs the init barrier (again, if the last attempt failed). Rejects when it fails. */
  init(): Promise<void>;
  onAlarm(name: string): Promise<void>;
  stop(): void;
}

/** How long a fresh worker waits for side panel pages to reconnect before publishing none. */
export const PANEL_SETTLE_MS = 1500;

export function createServices(ports: BgPorts, opts: ServiceOptions = {}): Services {
  const log = opts.log ?? console;
  const repo = new Repository(ports.local, ports.now, log);
  const lanes = new LaneQueue();
  const ctx = new BgContext(ports, repo, lanes, opts.directSchemes ?? ["chrome:", "about:"], log);
  const barrier = new ReadyBarrier();
  const ready = () => barrier.ready();
  let services: Services | null = null;
  const readyOrRetry = (): Promise<ReadyState> => {
    if (barrier.isDegraded && !barrier.isRunning && services) {
      void services.init().catch((e) => log.warn("[tabitat] init retry failed", e));
    }
    return barrier.ready();
  };
  const badge = new Badge(ctx);

  // Late-bound references (services depend on each other through narrow callbacks).
  let tracker: TabTracker | null = null;
  let sessionGuard: SessionGuard | null = null;

  const engineDeps: ConstructorParameters<typeof WorkspaceEngine>[1] = {
    takeGeneration: () => sessionGuard?.take() ?? Promise.resolve(null),
    refreshBadge: (w) => badge.refreshWindow(w),
    markDirty: (w) => tracker?.markDirty(w),
    snapshotNow: (w) => tracker?.snapshotNow(w) ?? Promise.resolve(),
  };
  if (opts.hooks) engineDeps.hooks = opts.hooks;
  if (opts.retryDelayMs !== undefined) engineDeps.retryDelayMs = opts.retryDelayMs;
  const engine = new WorkspaceEngine(ctx, engineDeps);

  const trackerDeps: ConstructorParameters<typeof TabTracker>[1] = {
    ready,
    isLocked: (w) => engine.isLocked(w),
    wasClosedBySwitch: (id, w) => engine.wasClosedBySwitch(id, w),
    onTabReplaced: (a, r) => engine.onTabReplaced(a, r),
    onSwitchClosedTab: (tabId, w, known) => engine.reconcileClosedTab(tabId, w, known),
    onOrphanedOp: async (w) => {
      const op = await repo.getOp(w);
      if (op && !engine.isBusy(w)) await engine.abandon(op, "window closed during the switch");
    },
    onWindowGone: async () => {
      await sessionGuard?.take().catch((e) => log.warn("[tabitat] generation failed", e));
    },
    onActivated: (tabId, windowId) => badge.refreshTab(tabId, windowId).catch(() => {}),
    // Late matches come in bursts (a delayed session restore): one storage-only generation per
    // grace period, so they cannot push the pre-restart generation out of the ring.
    takeStorageGeneration: () =>
      sessionGuard?.takeFromStorage({ coalesceMs: PROVISIONAL_MS }) ?? Promise.resolve(null),
    onLateMatch: () => sessionGuard?.recheckHint() ?? Promise.resolve(),
  };
  if (opts.debounceMs !== undefined) trackerDeps.debounceMs = opts.debounceMs;
  tracker = new TabTracker(ctx, trackerDeps);
  const trackerRef = tracker;

  sessionGuard = new SessionGuard(ctx, {
    lockWindow: (w) => engine.lockWindow(w),
    unlockWindow: (w) => engine.unlockWindow(w),
  });
  const guardRef = sessionGuard;

  const backup = new BackupService(ctx, {
    markDirty: (w) => trackerRef.markDirty(w),
    // backup.import runs in the global lane: call the un-laned snapshot directly.
    snapshotNow: (w) => trackerRef.snapshotNow(w),
    takeGeneration: () => guardRef.take({ force: true }),
    hasRunningOps: () => engine.hasRunningOps(),
  });
  const suspender = new Suspender(ctx, { isLocked: (w) => engine.isLocked(w) });
  const settingsSync = new SettingsSync(ctx);
  const pomodoro = new PomodoroService(ctx);
  const router = new CommandRouter({
    lanes,
    now: ports.now,
    ready: readyOrRetry,
    readOnly: READ_ONLY_COMMANDS,
    // backup.import resolves an open staging itself; everything else waits for it (T1).
    blocked: (type) => (type === "backup.import" ? Promise.resolve(null) : backup.blockingReason()),
    log,
  });
  const shortcuts = new Shortcuts({
    shell: ports.shell,
    windows: ports.windows,
    dispatch: (m) => router.dispatch(m),
    ready,
    newId: ports.newId,
    log,
  });
  const subs: Unsubscribe[] = [];

  services = {
    ports,
    ctx,
    repo,
    lanes,
    router,
    engine,
    tracker: trackerRef,
    sessionGuard: guardRef,
    backup,
    suspender,
    settingsSync,
    pomodoro,
    badge,
    shortcuts,
    barrier,
    initReport: null,
    ready,
    readyOrRetry,
    start() {
      trackerRef.start();
      // Fresh worker: no page is known yet. Open panels reconnect within ~500 ms and are
      // published as they identify; until then the stored list (the previous worker's) is left
      // as it is, so the popup does not flap to "Open side panel". If no page has reported by
      // PANEL_SETTLE_MS, none is open: [] is published.
      let panelWrite: Promise<void> = Promise.resolve();
      let panelsReported = false;
      const publishPanels = (ids: number[]) => {
        panelsReported = true;
        panelWrite = panelWrite
          .then(() => ports.session.set({ [BgKeys.sidePanelOpen]: ids }))
          .catch((e) => log.warn("[tabitat] sidepanel:open write failed", e));
      };
      subs.push(
        ports.shell.onSidePanelChange(publishPanels),
        shortcuts.start(),
        (() => {
          const timer = setTimeout(() => {
            if (!panelsReported) publishPanels([]);
          }, PANEL_SETTLE_MS);
          return () => clearTimeout(timer);
        })(),
        ports.events.onAlarm((name) => {
          void (services as Services)
            .onAlarm(name)
            .catch((e) => log.error("[tabitat] alarm failed", name, e));
        }),
        ports.events.onCommand((command, tab) => {
          // Synchronous: side panel / popup must open inside the gesture.
          void shortcuts.handle(command, tab).catch((e) => log.error("[tabitat] command", e));
        }),
        // Remote settings changes: pulled in lane key:settings once init is done.
        settingsSync.start(async (pull) => {
          if ((await readyOrRetry()).degraded) return;
          await lanes.run([Lane.key(Keys.settings), Lane.key(BgKeys.backupReminder)], pull);
        }),
      );
    },
    init() {
      const self = services as Services;
      return barrier.run(async () => {
        self.initReport = await runInit({
          ctx,
          engine,
          tracker: trackerRef,
          sessionGuard: guardRef,
          backup,
          settingsSync,
          flavor: opts.flavor ?? "default",
        });
      });
    },
    reinit() {
      const self = services as Services;
      return barrier.rerun(async () => {
        self.initReport = await runInit({
          ctx,
          engine,
          tracker: trackerRef,
          sessionGuard: guardRef,
          backup,
          settingsSync,
          flavor: opts.flavor ?? "default",
          holdsGlobalLane: true,
        });
      });
    },
    async onAlarm(name) {
      if ((await readyOrRetry()).degraded) return;
      switch (name) {
        case ALARMS.flushDirty:
          // Rediscovers durable dirty:* markers and op:switch:* records (not in-memory flags).
          await trackerRef.flushAll();
          await engine.resumePending();
          return;
        case ALARMS.sessionGen:
          await lanes.run([Lane.sessions], () => guardRef.take());
          // Post-grace housekeeping: end stale tentative matches, sweep unclaimed Unsorted.
          await trackerRef.expireTentative();
          await trackerRef.runUnsortedSweep();
          return;
        case ALARMS.suspendScan:
          await lanes.run(["suspender"], () => suspender.scan());
          return;
        case ALARMS.trashPurge:
          await lanes.run(TRASH_PURGE_LANES, () => purgeExpiredTrash(services as Services));
          return;
        case ALARMS.backupReminder:
          await lanes.run([Lane.key(BgKeys.backupReminder)], () => evaluateBackupReminder(ctx));
          return;
        case POMODORO_ALARM:
          await lanes.run([Lane.key(Keys.pomodoro)], () => pomodoro.onAlarm());
          return;
      }
    },
    stop() {
      trackerRef.stop();
      for (const off of subs.splice(0)) off();
    },
  };
  registerHandlers(router, services);
  return services;
}

/** Commands that still answer while init is degraded (they never write). */
export const READ_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  "op.status",
  "system.ping",
  // Only posts a message to the side panel page; writes no storage.
  "sidepanel.close",
  // Exports stay available in a degraded worker (they then skip the lastBackupAt stamp).
  "backup.export",
  "backup.exportHtml",
  "session.exportHtml",
]);

export { switchLanes };
