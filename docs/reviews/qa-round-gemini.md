# QA Review Report: Tabitat Post-QA Changeset

## (1) Verdict

**DO NOT SHIP (BLOCKED for v1.0.0).**

While the release delivers substantial functionality, shipping is blocked by:
1. **Critical Data Loss:** Closing an Unsorted window containing suspended tabs permanently destroys those tabs without trash or recently-closed entries, because `classifyUrl` checks raw suspended placeholder URLs and treats them as un-restorable.
2. **Worker Deadlock:** Concurrent `tabs.moveToWorkspace` operations across windows cause an inverted-lane acquisition deadlock (ABBA).
3. **Broken Shortcut Fallback:** `toggle-side-panel` and `open-search` shortcuts do not use the normal-window fallback, throwing unhandled exceptions when DevTools is focused.
4. **Bookmark Export Corruption:** Partial export failures leave orphaned, un-rolled-back folders and bookmarks, creating duplicate `(2)` folders upon retry.
5. **Privacy & Store Policy Mismatch:** [PRIVACY.md](file:///Users/sajid/Developer/personal/tabitat/PRIVACY.md#L151-L153) claims the `bookmarks` permission is only requested in Options and only reads data into Tabitat, whereas the code requests it from the popup/sidepanel and writes to user bookmarks.

---

## (2) Correctness Bugs

### 1. `tabs.moveToWorkspace` Lane Inversion Deadlock & Insufficient Busy Validation
* **File:** [handlers.ts](file:///Users/sajid/Developer/personal/tabitat/src/background/handlers.ts#L1005-L1027)
* **Diff Hunk:**
  ```typescript
  const lanes = [Lane.window(src), Lane.wsMeta, Lane.key(Keys.wsTabs(workspaceId))];
  if (owner !== null) lanes.push(Lane.window(owner));
  const out = await ctx.lanes.run(lanes, async () => {
    ...
    if ((await engine.isLocked(src)) || (await engine.isSwitching(workspaceId))) {
      throw switching();
    }
    ...
    if (owner !== null) {
      if (await engine.isLocked(owner)) throw switching();
      await ports.tabs.move(tabId, { windowId: owner, index: -1 });
  ```
* **Scenario:**
  1. *Deadlock:* User concurrently drags Tab A from Window 1 to Window 2, and Tab B from Window 2 to Window 1. Call A locks `Lane.window(1)` then waits for `Lane.window(2)`. Call B locks `Lane.window(2)` then waits for `Lane.window(1)`. Both calls deadlock. Furthermore, if `owner === src`, `Lane.window(src)` is appended twice, causing an immediate self-deadlock.
  2. *Busy check:* Outside the lanes, `engine.isBusy` is checked, but inside `lanes.run`, only `engine.isLocked` is checked. If an automated or queued switch operation starts on `src` or `owner` between line 1005 and lane acquisition, `isLocked` is false, and the tab move proceeds mid-switch, violating architectural switch isolation.
* **Severity:** High
* **Fix:** Deduplicate and canonically sort `lanes` by key before calling `ctx.lanes.run`. Inside `lanes.run`, verify `(await engine.isBusy(src))` and `owner !== null && (await engine.isBusy(owner))` alongside `isSwitching(workspaceId)`.

---

### 2. Silent Data Loss on Empty-Unsorted Window Removal
* **File:** [tab-tracker.ts](file:///Users/sajid/Developer/personal/tabitat/src/background/tab-tracker.ts#L564-L573)
* **Diff Hunk:**
  ```typescript
  const worthKeeping = (tabs?.tabs ?? []).some(
    (t) =>
      !isBlankPageUrl(t.url) && classifyUrl(t.url, this.ctx.classifyOptions()) !== "skip",
  );
  if (tabs && worthKeeping) {
  ```
* **Scenario:**
  1. If an Unsorted window contains tabs that were suspended by Tabitat, `t.url` is `chrome-extension://<id>/suspended.html#u=...`. `classifyUrl` checks the extension scheme without unwrapping and evaluates to `"skip"`. If all tabs in the window were suspended, `worthKeeping` is `false`, and the workspace is deleted outright with no entries sent to `recentlyClosed` or `trash`.
  2. If an Unsorted workspace contains saved links (`ws.meta.resources`), `worthKeeping` only checks `tabs.tabs`. Closing the window permanently deletes all saved links without trash recovery.
* **Severity:** Critical
* **Fix:** Unwrap placeholder URLs using `unwrapUrl(t.url, this.ctx.placeholderBase)` before calling `classifyUrl`, and include `(ws?.meta.resources?.length ?? 0) > 0` in `worthKeeping`.

---

### 3. Shortcut Fallback Omitted on Side Panel and Search
* **File:** [commands.ts](file:///Users/sajid/Developer/personal/tabitat/src/background/commands.ts#L695-L730)
* **Diff Hunk:**
  ```typescript
  const windowId = tab?.windowId ?? WINDOW_ID_CURRENT;
  switch (command) {
    case "toggle-side-panel":
      this.deps.shell.toggleSidePanel(windowId);
      return Promise.resolve();
    case "open-search":
      if (!this.deps.shell.openPopup()) this.deps.shell.openSidePanel(windowId);
      return Promise.resolve();
  ```
* **Scenario:** The normal-window fallback `targetWindow(tab)` was only applied to `this.rpc(...)`. When `toggle-side-panel` or `open-search` is triggered while focused on DevTools or a non-normal window, `tab` is undefined, setting `windowId = -2` (`WINDOW_ID_CURRENT`). `toggleSidePanel(-2)` checks `sidePanelPorts.get(-2)` (always false) and calls `chrome.sidePanel.open({ windowId: -2 })`, throwing an unhandled runtime error.
* **Severity:** Medium
* **Fix:** Resolve `targetWindow(tab)` for `toggle-side-panel` and `open-search` prior to delegating to `ShellPort`.

---

### 4. Side Panel Port Desync, Worker Restart Flapping, and Stale Session Keys
* **Files:** [chrome.ts](file:///Users/sajid/Developer/personal/tabitat/src/platform/chrome.ts#L1797-L1855), [services.ts](file:///Users/sajid/Developer/personal/tabitat/src/background/services.ts#L1120-L1136)
* **Diff Hunks:**
  * `src/platform/chrome.ts`:
    ```typescript
    closeSidePanel(windowId) {
      const port = sidePanelPorts.get(windowId);
      if (!port) return false;
      try {
        port.postMessage({ type: "close" });
        return true;
      } catch {
        sidePanelPorts.delete(windowId);
        publishSidePanels();
        return false;
      }
    }
    ```
  * `src/background/services.ts`:
    ```typescript
    start() {
      ...
      publishPanels([]);
    }
    ```
* **Scenario:**
  1. *Restart Flap:* On worker wake-up, `services.start()` immediately writes `sidepanel:open = []` to `storage.session`. Open side panel pages only reconnect after `RECONNECT_MS` (500 ms). During this window, the popup button reads "Open side panel" and calls `chrome.sidePanel.open` on an already-open panel.
  2. *Duplicate Ports:* If a panel page is reloaded or navigated, a new port connects before the old port disconnects, replacing `sidePanelPorts.get(windowId)`. Calling `closeSidePanel` only messages the new port; orphan ports never receive close signals.
  3. *Stale Session Keys:* `closeSidePanel` does not remove `windowId` from `sidePanelPorts` upon sending `{ type: "close" }`; it waits for `port.onDisconnect`. If the page unloads slowly or fails to close, session storage continues to advertise the panel as open.
* **Severity:** Medium
* **Fix:** In `closeSidePanel`, delete the port and invoke `publishSidePanels()` immediately. Do not wipe `sidepanel:open` to empty on startup if session storage contains active window IDs; verify them first or allow a reconnection grace window.

---

### 5. Bookmark Export Partial Failure and Root Detection Flaws
* **File:** [bookmarksExport.ts](file:///Users/sajid/Developer/personal/tabitat/src/ui/bookmarksExport.ts#L2181-L2248)
* **Diff Hunk:**
  ```typescript
  export function pickOtherBookmarks(roots: readonly Node[]): Node | undefined {
    const kids = roots[0]?.children ?? [];
    return kids.find((k) => k.id === "2") ?? kids[1] ?? kids[0];
  }
  ...
  for (const { meta, tabs } of items) {
    const title = uniqueFolderName(meta.name, taken);
    taken.add(title);
    const folder = await bm.create({ parentId: root.id, title });
    for (const e of workspaceBookmarkEntries(tabs, meta.resources ?? [], base)) {
      await bm.create({ parentId: folder.id, title: e.title, url: e.url });
      bookmarks++;
    }
    folders.push(title);
  }
  ```
* **Scenario:**
  1. *Partial Failure:* If `bm.create` throws midway (quota exceeded, browser crash, invalid URL), there is no cleanup or rollback. Orphaned folders and partial bookmarks remain in the browser tree. Retrying creates duplicate `(2)` folders because `uniqueFolderName` sees the leftover folders in `taken`.
  2. *Root Fallback:* On non-Chrome Chromium browsers (or atypical tree roots), `k.id === "2"` does not exist. Falling back to `kids[0]` writes `Tabitat` folders directly onto the visible Bookmarks Bar.
* **Severity:** High
* **Fix:** Track created folder IDs; on error, remove created folders via `chrome.bookmarks.removeTree` or report partial success counts accurately. Validate root titles before falling back to `kids[0]`.

---

### 6. Popover Viewport Overflow and Style Mutation Clamping
* **File:** [Menu.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/components/Menu.tsx#L2372-L2378)
* **Diff Hunk:**
  ```typescript
  const max = Math.max(0, window.innerWidth - r.width - 4);
  const left = Math.min(Math.max(0, r.left), max);
  if (left !== r.left) {
    el.style.right = "auto";
    el.style.left = `${left}px`;
  }
  ```
* **Scenario:** When a workspace name is long, `r.width` can exceed `window.innerWidth - 4` in a 360 px popup or 320 px sidepanel. `max` becomes `0` and `left` becomes `0`, but `maxWidth` is never constrained. The right side of the popover overflows offscreen and becomes inaccessible. Additionally, modifying `el.style.left` in `useLayoutEffect` conflicts with Preact re-renders that re-apply inline `style` props, causing position jumping.
* **Severity:** Medium
* **Fix:** Apply `max-width: calc(100vw - 8px)` and `overflow-x: hidden` in [Menu.module.css](file:///Users/sajid/Developer/personal/tabitat/src/ui/components/Menu.module.css). Calculate clamped coordinates in Preact state before rendering.

---

### 7. Pomodoro Cycle Desynchronization on Mid-Cycle Configuration Change
* **File:** [machine.ts](file:///Users/sajid/Developer/personal/tabitat/src/core/pomodoro/machine.ts#L1478-L1480)
* **Diff Hunk:**
  ```typescript
  const round = state.phase === "longBreak" ? 1 : state.round + 1;
  return { phase: "work", endsAt: now + phaseDurationMs("work", settings), round };
  ```
* **Scenario:** `round` resets to 1 exclusively when exiting `longBreak`. If `roundsBeforeLong` is modified in settings to a lower number during an active cycle (or if `state.round` was previously higher), `complete` continues incrementing `round` without triggering `longBreak` until `state.round % every === 0` happens to align on a subsequent multiple. Furthermore, if `state.round === 0`, `0 % every === 0` immediately triggers `longBreak`.
* **Severity:** Low
* **Fix:** Clamp `round` on every transition: `const round = state.phase === "longBreak" || state.round >= every ? 1 : state.round + 1;`.

---

### 8. Broken Keyboard Navigation in Card Views (`useRoving`)
* **Files:** [WorkspacesSection.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/sections/WorkspacesSection.tsx#L3926-L3931), [Header.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/sections/Header.tsx#L3800)
* **Diff Hunk:**
  ```typescript
  <WorkspaceRow
    ...
    card={panel}
    dropTab
  />
  ```
* **Scenario:** In the side panel, `card={panel}` renders workspaces in a multi-column card grid. However, `useRoving` is instantiated without a `columns` callback. ArrowUp and ArrowDown perform linear `+1` / `-1` array traversal instead of moving vertically between grid rows. In [Header.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/sections/Header.tsx#L3800), selecting "All workspaces…" calls `focusList(WS_LIST_ID)`, which loses focus to `document.body` if the workspace list is empty.
* **Severity:** Medium
* **Fix:** Supply a `columns` resolver to `useRoving` for card mode, and add fallback focus handling in `focusList` when the item list is empty.

---

## (3) Accessibility Regressions

1. **`menuitemradio` Mixed in Header Menu Without ARIA Group:**
   In [Menu.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/components/Menu.tsx#L2413-L2420) and [Header.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/sections/Header.tsx#L3812-L3823), items with `role="menuitemradio"` (workspaces) are siblings of action buttons with `role="menuitem"` ("All workspaces...", "New workspace"). Under WAI-ARIA APG, radio items in a menu must be contained in a `role="group"` with an accessible label (`aria-label="Workspaces"`). Screen readers fail to announce the radio group boundaries and group item counts. Biome lint suppression was added instead of correcting the DOM structure.
2. **`WorkspaceForm` Radio Buttons Lack Name Scoping and Clean Hints:**
   In [WorkspaceForm.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/components/WorkspaceForm.tsx#L2474-L2494), `name="ws-contents"` is hardcoded and collisions occur if multiple forms mount. In addition, `<small class={s.hint}>` is placed directly inside `<label>`, causing screen readers to announce the title and hint as one run-on string without pause. It should use `aria-describedby`.
3. **`ConfirmButton` WCAG 2.2.1 Timing Failure and Silent State Change:**
   In [ConfirmButton.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/components/ConfirmButton.tsx#L2286-L2305), clicking the button arms it with a 4-second timeout. Screen readers receive no live announcement (`aria-live`) indicating that confirmation is required, and the 4-second expiration violates WCAG 2.2.1 (Timing Adjustable) for users with motor or cognitive impairments.
4. **Card Navigation Grid Role Disconnect:**
   In [WorkspaceRow.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/components/WorkspaceRow.tsx#L2710-L2727), cards rendered in a visual 2D grid retain `role="row"` containing `role="gridcell"`. Screen readers announce each card as a 1-cell row ("Row 1 of 15, column 1 of 1"), contradicting the visual multi-column layout.

---

## (4) Privacy & Store Policy Discrepancies

* **Popup/Sidepanel Invocation Undocumented:**
  [PRIVACY.md](file:///Users/sajid/Developer/personal/tabitat/PRIVACY.md#L151-L153) and [README.md](file:///Users/sajid/Developer/personal/tabitat/README.md#L169-L171) state that `bookmarks` is requested *only* when clicking "Choose bookmarks..." in Options. However, [WorkspaceRow.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/components/WorkspaceRow.tsx#L2664-L2669) requests the permission directly from the popup and side panel menus via "Save as bookmarks folder".
* **Missing Revocation Route:**
  [PRIVACY.md](file:///Users/sajid/Developer/personal/tabitat/PRIVACY.md#L152) states: *"You can remove the permission afterwards from the same page."* Users granting the permission via the popup or side panel have no removal control there and are not directed to Options › Data.
* **Unstated Bookmark Writing:**
  [PRIVACY.md](file:///Users/sajid/Developer/personal/tabitat/PRIVACY.md#L152) describes only read operations: *"the import copies the titles and URLs of the folders you pick into Tabitat's own storage."* It omits that "Save as bookmarks folder" creates folders and bookmark nodes directly inside the browser's bookmark tree.
* **Store Listing Justification:**
  In [store/README.md](file:///Users/sajid/Developer/personal/tabitat/store/README.md#L150), permission usage must explicitly declare that it creates and writes bookmark tree nodes under `Other bookmarks > Tabitat` upon explicit user request.

---

## (5) Top 10 Concrete Changes (Ranked)

1. **Unwrap Suspended URLs in Unsorted Window Check:** In [tab-tracker.ts](file:///Users/sajid/Developer/personal/tabitat/src/background/tab-tracker.ts#L569-L572), pass `unwrapUrl(t.url, this.ctx.placeholderBase)` to `classifyUrl` and include `ws?.meta.resources?.length` to stop deleting suspended tabs and saved links.
2. **Deduplicate and Sort Lanes in `moveToWorkspace`:** In [handlers.ts](file:///Users/sajid/Developer/personal/tabitat/src/background/handlers.ts#L1006-L1008), sort unique lane IDs before invoking `lanes.run` to prevent ABBA deadlocks.
3. **Re-verify `engine.isBusy` Within Movement Lanes:** In [handlers.ts](file:///Users/sajid/Developer/personal/tabitat/src/background/handlers.ts#L1017-L1023), check `engine.isBusy(src)` and `owner !== null && engine.isBusy(owner)` inside the lane callback.
4. **Use Fallback Window for `toggle-side-panel` Shortcut:** In [commands.ts](file:///Users/sajid/Developer/personal/tabitat/src/background/commands.ts#L695-L700), resolve `targetWindow(tab)` before invoking `toggleSidePanel` to prevent crashes when DevTools is focused.
5. **Roll Back / Clean Up Failed Bookmark Exports:** In [bookmarksExport.ts](file:///Users/sajid/Developer/personal/tabitat/src/ui/bookmarksExport.ts#L2238-L2248), wrap folder creation in a `try/catch` block that deletes created nodes on failure before rethrowing.
6. **Graceful Worker Startup for `sidepanel:open`:** In [services.ts](file:///Users/sajid/Developer/personal/tabitat/src/background/services.ts#L1135), avoid overwriting existing session storage IDs with `[]` until reconnection timers elapse.
7. **Wrap `menuitemradio` in ARIA Group:** In [Menu.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/components/Menu.tsx#L2410-L2432) and [Header.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/sections/Header.tsx#L3812), render radio workspaces inside `<div role="group" aria-label="Workspaces">`.
8. **Supply `columns` Callback to `useRoving` for Cards:** In [WorkspacesSection.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/sections/WorkspacesSection.tsx#L71), configure `columns` in `useRoving` to enable ArrowUp/ArrowDown 2D traversal in side panel cards.
9. **Eliminate 4s Auto-Disarm in `ConfirmButton`:** In [ConfirmButton.tsx](file:///Users/sajid/Developer/personal/tabitat/src/ui/components/ConfirmButton.tsx#L2286-L2291), replace the 4-second timeout with an explicit Cancel button or add an `aria-live` status announcement to satisfy WCAG 2.2.1.
10. **Align Privacy Policy and Store Listing with Bookmark Creation:** Update [PRIVACY.md](file:///Users/sajid/Developer/personal/tabitat/PRIVACY.md#L151-L153) and [store/README.md](file:///Users/sajid/Developer/personal/tabitat/store/README.md#L150) to document that bookmarks are written to `Other bookmarks > Tabitat` and that permissions can be requested from the popup and side panel.
