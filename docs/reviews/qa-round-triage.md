# Post-QA change set review triage (commits after a9abdeb)

Reviewers: Codex GPT-6 (`qa-round-codex.md`, read-only sandbox at the post-QA head; typecheck, lint,
i18n green there, vitest blocked by EPERM) and Gemini 3.8 Flash High (`qa-round-gemini.md`,
bundle `qa-round-bundle.txt` = commit list + MANUAL-QA results + ARCHITECTURE §4 + the full
diff). Every finding re-checked against the source.

Legend: ✅ accepted (fixed) · ➖ accepted with a different fix · ⏭ deferred · ❌ rejected.

## Codex findings

| # | Finding | Sev | Decision | Evidence / fix |
|---|---|---|---|---|
| C2.A | Moving the last tab out of a named workspace ("saved" branch) leaves it saved in the source: Chrome closes the emptied window and the tracker's last-known snapshot (which still lists the tab) is written to the source workspace. A placeholder moved into a live window keeps `w=<origin>` in its URL, so the destination's snapshot treats it as foreign and drops it | P1 | ✅ | Verified (`handlers.ts` saved branch closes after `setMany`; `tab-tracker.ts` `handleWindowRemoved` snapshots `lastKnownWindow`; `snapshotOptsFor` marks foreign placeholders). Fix: the handler tells the tracker to forget the tab before closing it (so a closing window's snapshot excludes it) and, for the live branch, re-stamps a placeholder URL with the destination workspace id before `tabs.move`. Tests for both. |
| C2.B | Busy check before the lanes misses a target still switching before ownership commits | P2 | ❌ | Inside the lanes the handler re-checks `engine.isLocked(src)`, `isSwitching(workspaceId)` and the owner, and retries once when ownership changed; a switch that starts after the pre-check is caught there. |
| C2.C | Save succeeds, `tabs.remove` fails, the user retries: the saved tab is appended twice | P2 | ✅ | Verified (plain append). The saved branch skips the append when the target already holds that normalized URL (still closes the tab). |
| C2.D | `store.ts` initial read of `sidepanel:open` can overwrite a newer `[]` event (guard is `length === 0`) | P2 | ✅ | Verified. The initial read applies only when no change event has arrived yet. |
| C2.E | Duplicate side-panel ports per window: disconnecting one removes the survivor's presence | P2 | ❌ | `onDisconnect` deletes the entry only when `sidePanelPorts.get(windowId) === port` (identity check), so a newer port survives an older one's disconnect. |
| C2.F | Toggle with no command tab looks up `WINDOW_ID_CURRENT` (-2) and cannot close | P2 | ➖ | Opening must stay synchronous; closing need not. With no tab the shortcut now resolves the last focused normal window asynchronously and closes an open panel there, else opens as before. |
| C2.G | Bookmarks root chosen by id "2" / child order | P2 | ✅ | Prefer `folderType === "other"` (Chrome 134+), then the id, then the order. |
| C2.H | Exports not serialized across surfaces; a failed `bookmarks.create` leaves partial output reported only as an error | P2 | ✅ | Module-level queue (one export at a time per page); on failure the toast reports what was created ("Saved N of M bookmarks to …"). Cross-surface races cannot be serialized from the UI; the folder lookup re-reads the tree right before creating, which is the honest limit. |
| C2.I | Header menu can exceed the popup height; no scroll | P2 | ✅ | `max-height` to the viewport with `overflow: auto`. |
| C2.J | Remove-permission control only inside the loaded-tree branch; hidden when `loadFolders()` fails | P2 | ✅ | Verified. Shown whenever `granted`, including the load-failed state. |
| C2.K | Empty-Unsorted removal ignores saved links/notes/todos | low | ⏭ | Unsorted workspaces have no notes/todos scope of their own and rarely links; the trash path already behaved this way. Noted. |
| C2.L | Armed Replace button stays armed when the file changes | low | ✅ | Reset the confirmation when the file input changes. |
| C2.M | Pomodoro machine | - | - | No regression found. |
| C3.a | Disabled "open elsewhere" entries excluded from keyboard traversal, hiding their hint | a11y | ✅ | APG allows focusable disabled items; they stay in the arrow order and announce the hint, Enter does nothing. |
| C3.b | Backup import confirmation uses the timed `ConfirmButton` instead of the inline group used elsewhere | a11y | ✅ | Switched to the group pattern (focus on Cancel, Escape cancels). |
| C3.c | Move-to-workspace is drag-only; no keyboard path | a11y | ✅ | "Move to workspace…" in the tab row menu opens a second-level list of workspaces (Back returns), Enter moves; same command. |
| C3.d | menuitemradio, form radios, confirm group, roving: no regression | - | - | - |
| C4.a | PRIVACY says settings sync is the only thing that can leave the device; bookmarks written by the export are synced by Chrome if bookmark sync is on | must fix | ✅ | Reworded in PRIVACY and store/README. |
| C4.b | store/README "never leaves the device" for the bookmarks permission | must fix | ✅ | Qualified: the export writes bookmarks you asked for, and the browser may sync them. |
| C4.c | PRIVACY "Deleting your data" implies uninstall removes everything; exported bookmarks survive | must fix | ✅ | Added. |
| C4.d | Describe what the export writes (full URLs and titles under Other bookmarks / Tabitat, all named workspaces for the bulk button) | - | ✅ | Added to both documents. |
| C5 | Missing tests (moves: last tab, placeholder, failed close; side panel: stale read, no-tab toggle; export: roots, failure mid-way; permission UI: granted + load failure; menu height; backup confirm reset) | tests | ✅ partial | Added with the fixes above; concurrency across surfaces and real-Chrome lifecycle stay manual. |

## Gemini findings

Gemini's line numbers are bundle offsets. Its two "critical" blockers are false positives
(evidence below); the real items overlap Codex or are small.

| # | Finding | Sev | Decision | Evidence / fix |
|---|---|---|---|---|
| G2.1 | `tabs.moveToWorkspace` lanes: duplicate `Lane.window(src)` self-deadlock when owner = src; ABBA deadlock across two windows; busy check inside the lane uses `isLocked` not `isBusy` | high | ❌ | `LaneManager.run` dedupes (`new Set(lanes)`) and acquires all lanes atomically: it waits on every current tail with one `Promise.all`, then registers the new tail on all lanes synchronously, so two runs can never hold a partial set. `isLocked` is the persisted-op check, stricter than the in-memory `isBusy`. |
| G2.2 | Empty-Unsorted removal classifies raw suspended placeholder URLs as "skip" and deletes suspended tabs | critical | ❌ | Saved tabs never hold placeholder URLs: `snapshotWindow` unwraps them (`url = ph?.u ?? raw`, `src/core/ops/snapshot.ts`), so `worthKeeping` sees the real URLs. |
| G2.3 | `toggle-side-panel` / `open-search` lack the normal-window fallback when the command has no tab | medium | ➖ | = C2.F (close path resolved asynchronously; opening cannot wait for an await). |
| G2.4 | Worker start publishes `sidepanel:open = []`, flapping until the panels reconnect; `closeSidePanel` leaves the id until disconnect | medium | ➖ | Startup publishes `[]` only if no panel identified itself within 1.5 s. `window.close()` disconnects the port at once, so the second half does not occur. |
| G2.5 | No rollback on a failed `bookmarks.create`: retry makes "(2)" folders; root fallback to `kids[0]` can write onto the Bookmarks bar on other browsers | high | ✅ | The folder created in the failed run is removed (`removeTree` on that id only) and an error toast says nothing was saved; the root is `folderType === "other"`, then id "2", then a title match, else a clear error (never the first child). |
| G2.6 | Menu clamp: a popover wider than the viewport overflows on the right | medium | ✅ | `max-width: calc(100vw - 8px)`. |
| G2.7 | Pomodoro: lowering `roundsBeforeLong` mid-cycle delays the long break | low | ✅ | Long break when `round >= roundsBeforeLong`. (`round` starts at 1; the "round 0" case cannot occur.) |
| G2.8 | Side panel cards: no `columns` for `useRoving`; `focusList` on an empty list drops focus | medium | ❌ | `WorkspacesSection` passes `columns` for the panel variant and `onEmpty`; `focusList` is only called with a non-empty list and returns false otherwise. |
| G3.1 | `menuitemradio` workspace items not inside a labelled `role="group"` | a11y | ✅ | Wrapped in a group labelled "Workspaces". |
| G3.2 | `WorkspaceForm` radio `name` collides across instances; hint text inside the label | a11y | ✅ | `useId` for the group name; hint via `aria-describedby`. |
| G3.3 | `ConfirmButton` 4 s auto-disarm with no announcement (WCAG 2.2.1) | a11y | ✅ | No timed disarm; disarms on blur/Escape/Cancel; armed state announced politely. ImportBackup already moved to the inline group (C3.b). |
| G3.4 | Cards keep `role="row"/"gridcell"` (one-cell rows) | a11y | ❌ | Deliberate: the card grid is a two-dimensional ARIA grid with roving focus (Phase 5 C3.3), documented in UI-SPEC. |
| G4.1–4.4 | PRIVACY/README say the bookmarks permission is requested only from Options "Choose bookmarks…"; no removal route named for popup grants; export's write behaviour undocumented | privacy | ✅ | Reworded: requested from the import and from "Save as bookmarks folder" (popup, side panel, Options); removed in Options, Data; the export creates folders and bookmarks under Other bookmarks / Tabitat. |
