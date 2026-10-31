## 1. Verdict

**Do not ship these seven commits unchanged as v1.0.0.** The principal blocker is incorrect saved-state ownership when moving the last tab out of a named workspace, especially a suspended placeholder. Bookmark-export privacy disclosures also need correction before submission.

Typecheck, lint/core-purity, and i18n passed. Vitest could not start because writing `node_modules/.vite-temp` returned EPERM. No builds or Playwright were run; **the 40 KB gzip popup budget remains unverified**.

The reviewed changes preserve worker-owned storage writes and synchronous gesture calls. UI-side bookmark writes are the authorized exception.

## 2. Correctness bugs

**A. P1 — Moving the final tab leaves it saved in the source workspace.**  
[src/background/handlers.ts:308](/Users/sajid/Developer/personal/tabitat/src/background/handlers.ts:308), [src/background/tab-tracker.ts:563](/Users/sajid/Developer/personal/tabitat/src/background/tab-tracker.ts:563).

- **Scenario:** Named workspace A has one tab; move it into live workspace B. Chrome closes A’s window. The detach flush cannot snapshot the vanished window, and window-close handling deliberately refuses to write an empty named-workspace snapshot. A retains the moved tab.
- **Consequence:** Reopening A duplicates it. For a suspended tab carrying A’s workspace/saved-tab identifiers, B’s tracker also excludes it because it remains saved in A ([tab-tracker.ts:323](/Users/sajid/Developer/personal/tabitat/src/background/tab-tracker.ts:323)). B therefore fails to retain the moved tab.
- **Fix:** Explicitly reconcile source and destination ownership for an intentional transfer, including final-tab closure and placeholder provenance. Distinguish a known-empty source from missing last-known information.

**B. P2 — “Busy” handling is incomplete, although the lanes prevent concurrent switching.**  
[src/background/handlers.ts:286](/Users/sajid/Developer/personal/tabitat/src/background/handlers.ts:286).

- **Scenario:** B is being opened by a switch but has no committed owner yet. The initial check covers only source/owner windows. The move queues behind `Lane.wsMeta`; after the switch completes, ownership changes and the retry moves the tab.
- **Consequence:** A request made during the target’s switch executes later instead of returning the documented `busy`.
- **Fix:** Check target-workspace switching before enqueueing, retain the in-lane recheck, and test with an actually running switch.
- **Assessment:** Source/destination window lanes, shared metadata lane, ownership revalidation and bounded retry are otherwise sound. I found no basis for claiming these paths mutate concurrently with a normal lane-held switch.

**C. P2 — Saved-tab transfer has no recovery for failure between save and close.**  
[src/background/handlers.ts:327](/Users/sajid/Developer/personal/tabitat/src/background/handlers.ts:327).

- **Scenario:** Saving succeeds but `tabs.remove` fails. The RPC reports failure; retry appends another saved tab with a fresh ID. Navigation or a native cross-window move during the storage write can also make the subsequent close act on changed content/location.
- **Fix:** Track transfer identity/progress, revalidate before closing, and report a partial success when the tab was saved but remains open. Preserve changed content rather than blindly closing it.

**D. P2 — Side-panel initialization can resurrect stale presence.**  
[src/ui/store.ts:307](/Users/sajid/Developer/personal/tabitat/src/ui/store.ts:307).

- **Scenario:** Initial session read captures `[windowId]`; a newer close event sets `[]`; the delayed read resolves. Checking `length === 0` incorrectly treats the newer empty state as “not initialized.”
- **Consequence:** Popup says “Close side panel” and sends a no-op close instead of opening it.
- **Fix:** Use an explicit `seenChange` flag, as `useStorageKey` already does.

**E. P2 — Duplicate side-panel connections lose track of surviving pages.**  
[src/platform/chrome.ts:398](/Users/sajid/Developer/personal/tabitat/src/platform/chrome.ts:398).

- **Scenario:** Two pages identify the same window. The second overwrites the first; disconnecting the second removes presence even though the first remains.
- **Fix:** Keep a set of ports per window and close all, or explicitly retire the previous connection.
- **Lifecycle assessment:** Normal disconnect cleanup checks port identity correctly; worker restart clears session presence and pages retry after 500 ms. Window closure normally relies on port disconnect. There is no explicit window-removal cleanup or close acknowledgement, so those lifecycle cases need adapter-level tests. A connected port is not independently verified panel visibility.

**F. P2 — Side-panel shortcut does not receive the new fallback behavior.**  
[src/background/commands.ts:27](/Users/sajid/Developer/personal/tabitat/src/background/commands.ts:27).

- **Scenario:** No command tab is supplied. Toggle looks up port key `-2`, while connected pages register concrete window IDs; it cannot close the existing panel. A supplied non-normal window also bypasses `targetWindow`.
- **Fix:** Maintain a synchronously available last-focused-normal-window ID for gesture-sensitive commands. Do not introduce an `await` before `sidePanel.open`.
- Workspace next/previous and suspension correctly use the new normal-window fallback.

**G. P2 — Bookmark destination assumes fixed root IDs/order.**  
[src/ui/bookmarksExport.ts:54](/Users/sajid/Developer/personal/tabitat/src/ui/bookmarksExport.ts:54).

- **Scenario:** A bookmark tree lacks ID `"2"` and its second child is not Other bookmarks. Export writes to the wrong root or fails on an unsuitable destination.
- **Fix:** Select a writable `folderType: "other"` root, with an explicit policy for multiple local/account roots. Chrome documents that folder types can have multiple instances; fixed IDs/order are insufficient. [Chrome bookmark API](https://developer.chrome.com/docs/extensions/reference/api/bookmarks).

**H. P2 — Export suffixing is correct sequentially, but export is neither serialized nor recoverable.**  
[src/ui/bookmarksExport.ts:103](/Users/sajid/Developer/personal/tabitat/src/ui/bookmarksExport.ts:103), [src/ui/options/DataSection.tsx:73](/Users/sajid/Developer/personal/tabitat/src/ui/options/DataSection.tsx:73).

- **Scenario:** Double-click or two surfaces export concurrently. Both observe the same children and create duplicate `Tabitat` roots or unsuffixed workspace folders.
- **Partial failure:** A later `bookmarks.create` rejection leaves earlier folders/bookmarks behind, but the UI reports only an error. Retrying creates another folder.
- **Fix:** Serialize extension exports across surfaces; disable repeat submission; return created folder IDs/counts and a localized partial-result message. Any rollback must affect only nodes created by that invocation.

**I. P2 — Header menu can exceed the viewport despite clamping.**  
[src/ui/components/Menu.tsx:62](/Users/sajid/Developer/personal/tabitat/src/ui/components/Menu.tsx:62), [src/ui/components/Menu.module.css:19](/Users/sajid/Developer/personal/tabitat/src/ui/components/Menu.module.css:19).

- **Scenario:** Fifteen workspace entries, “All workspaces…”, three actions, separator and padding exceed the 540 px popup. Moving the top to 4 px does not make the menu fit.
- **Fix:** Constrain height to available viewport space, enable scrolling, constrain width, and recalculate on resize/content changes. The current test checks only horizontal placement of a tiny mocked rectangle.

**J. P2 — Permission removal still disappears when bookmark loading fails.**  
[src/ui/options/BookmarksSection.tsx:78](/Users/sajid/Developer/personal/tabitat/src/ui/options/BookmarksSection.tsx:78), [BookmarksSection.tsx:190](/Users/sajid/Developer/personal/tabitat/src/ui/options/BookmarksSection.tsx:190).

- **Scenario:** Permission is granted, but `loadFolders()` fails. The removal control exists only inside the successfully loaded-tree branch.
- **Fix:** Track permission independently of tree loading and render removal whenever granted. Invalidate pending loads on `onRemoved`, preventing an older successful load from restoring revoked state.

**Other requested paths:**

- **Empty Unsorted:** Index removal is present at [tab-tracker.ts:603](/Users/sajid/Developer/personal/tabitat/src/background/tab-tracker.ts:603); no “Unsorted is absent from the index” bug. However, “empty” considers only tabs. Saved links can become unrecoverable and scoped notes/todos orphaned when metadata is removed. This is an **existing limitation of the close path**, not wholly introduced here.
- **ImportBackup:** Shared storage observation and RPC usage are appropriate. An inherited confirmation flaw remains: changing files does not reset an armed replace button ([ImportBackup.tsx:64](/Users/sajid/Developer/personal/tabitat/src/ui/sections/ImportBackup.tsx:64), [ConfirmButton.tsx:14](/Users/sajid/Developer/personal/tabitat/src/ui/components/ConfirmButton.tsx:14)). Key/reset confirmation by file and mode; invalidate out-of-order file reads.
- **Pomodoro:** The long-break transition correctly resets round to 1; `skip` shares that transition. No regression found at [machine.ts:41](/Users/sajid/Developer/personal/tabitat/src/core/pomodoro/machine.ts:41).

## 3. Accessibility regressions

- **Header menu:** `menuitemradio` and conditional `aria-checked` are correctly implemented at [Menu.tsx:137](/Users/sajid/Developer/personal/tabitat/src/ui/components/Menu.tsx:137). The selector includes radio items. However, disabled “open elsewhere” entries are excluded from keyboard traversal at line 40, making their explanatory hints unavailable through menu navigation. Keep disabled menu items focusable but non-activatable. The viewport overflow above also affects keyboard users.
- **WorkspaceForm radios:** No demonstrated regression. Native radios, shared name, labels and fieldset legend are present at [WorkspaceForm.tsx:69](/Users/sajid/Developer/personal/tabitat/src/ui/components/WorkspaceForm.tsx:69).
- **Confirm group:** Existing [options/actions.tsx:48](/Users/sajid/Developer/personal/tabitat/src/ui/options/actions.tsx:48) correctly uses a labelled nonmodal group, Cancel focus and Escape restoration. It is unchanged. The newly embedded backup confirmation uses the older timed button instead; use the established group pattern for consistent, explicit confirmation.
- **Card navigation / `useRoving`:** Columns and `onEmpty` remain wired at [WorkspacesSection.tsx:29](/Users/sajid/Developer/personal/tabitat/src/ui/sections/WorkspacesSection.tsx:29). The hook is unchanged; no new navigation regression established.
- **New move action is drag-only:** [WorkspaceRow.tsx:121](/Users/sajid/Developer/personal/tabitat/src/ui/components/WorkspaceRow.tsx:121) exposes no equivalent keyboard destination picker. `p` saves a link and is not equivalent. Add “Move to workspace…” to tab actions.

## 4. Privacy/store

**The bookmarks permission descriptions acknowledge export, but the surrounding promises are now incomplete.**

- [PRIVACY.md:36](/Users/sajid/Developer/personal/tabitat/PRIVACY.md:36) and line 40 describe settings sync as the only exception to local storage/transmission. Exported bookmark URLs and titles can also be synced by Chrome, independently of Tabitat’s settings-sync toggle. Chrome exposes bookmark `syncing` state. [Chrome bookmark API](https://developer.chrome.com/docs/extensions/reference/api/bookmarks).
- [store/README.md:73](/Users/sajid/Developer/personal/tabitat/store/README.md:73) says tab data “never leaves the device.” Qualify this for user-requested bookmark export and browser-managed sync.
- [PRIVACY.md:89](/Users/sajid/Developer/personal/tabitat/PRIVACY.md:89) implies uninstall deletes everything. Exported bookmarks survive uninstall and permission removal; explain deletion through the browser’s bookmark manager.
- Expand [PRIVACY.md:81](/Users/sajid/Developer/personal/tabitat/PRIVACY.md:81) and [store/README.md:82](/Users/sajid/Developer/personal/tabitat/store/README.md:82): export creates folders and writes full URLs/titles under Other bookmarks/Tabitat, including all named workspaces for the bulk action. Existing bookmarks are retained.
- Reviewer-facing explanation should distinguish **browser-managed bookmark sync** from extension network requests. CSP does not prevent the browser syncing bookmarks.

Permission requests precede asynchronous loading in the row action and precede awaits in bulk export. No extra permission-confirmation flow is needed.

## 5. Tests: missing cases

The diff adds useful happy-path coverage, but leaves these cases:

- **Moves:** Final-tab source closure; suspended placeholder transfer; destination close immediately after attach; source/target switches paused mid-operation; ownership change during lookup; failed close after successful save; navigation/native move during save.
- **Side panel:** Real Chrome-shell adapter with duplicate ports and disconnect order; worker restart/reconnect; window close; failed identification; failed close delivery; stale initial read after a newer empty event; no-tab shortcut toggle.
- **Bookmarks export:** Modern/multiple Other roots, managed roots, existing root reuse, concurrent exports, denied permission, failure on the Nth create, partial-result reporting.
- **Permission UI:** Granted permission plus tree-load failure; revocation during pending load; repeated grant/remove events.
- **UI:** Full-height menu at maximum entries, zoom/narrow viewport, disabled radio-item keyboard traversal, keyboard move alternative.
- **Backup:** Replace confirmation, changing file while armed, out-of-order file reads, controls during import, recovery-page reuse.
- **Unsorted:** No tabs but saved links/notes/todos; missing versus explicitly empty last-known state.
- **Release:** Fresh final-HEAD bundle budgets. Manual QA’s Q6/Q7/Q12 notes leave parts of their stated assertions unverified ([docs/MANUAL-QA.md:43](/Users/sajid/Developer/personal/tabitat/docs/MANUAL-QA.md:43)).

## 6. Top 10 concrete changes, ranked

1. **P1:** Fix final-tab transfer ownership and suspended-placeholder destination persistence.
2. **P1:** Correct privacy/store claims about bookmark sync and exported-data deletion.
3. **P2:** Make saved-tab transfers recoverable across save/close failure and revalidate before closure.
4. **P2:** Select bookmark roots by supported metadata and a defined local/account policy.
5. **P2:** Serialize bookmark exports and report partial completion.
6. **P2:** Fix side-panel initial-read ordering and duplicate-port accounting.
7. **P2:** Give gesture-sensitive shortcuts a synchronous normal-window fallback.
8. **P2:** Bound and scroll the header menu; preserve keyboard access to disabled entries.
9. **P2:** Expose keyboard “Move to workspace…” and reset backup confirmation when its input changes.
10. **Release gate:** Add the missing lifecycle/concurrency tests, rerun Vitest outside this sandbox, and verify final-HEAD budgets for both builds.