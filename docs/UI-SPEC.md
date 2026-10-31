# Tabitat UI spec — Phase 2 (popup, side panel, recovery)

Design goals: instant (paints from storage, no spinner on open), keyboard
first, dense but calm, identical components in popup and side panel,
light/dark via tokens in `src/ui/theme.css`. No web fonts, no icons font
(inline SVG, 16 px, `currentColor`). All strings via `src/i18n` (en only
for now, keys stable).

## Shared read model
Every surface reads with `useStorageKey` (storage.local + onChanged) and
writes only via `send()` RPC. Signals: `workspaces` (index + metas),
`currentWindowId` (`chrome.windows.getCurrent`), `windowState`,
`liveTabs` (via `chrome.tabs.query({currentWindow:true})` + tabs events;
the UI may activate, focus, or close a single tab directly: plain browser events
the tracker already auto-saves; anything that changes saved workspace state goes
through the `send()` RPC), `op` (`op.status`),
`recoveryPending`, `settings`.

## Popup (360 × 540)
```
┌──────────────────────────────────────────┐
│ ● Work ▾            [⌕] [▯ side] [⚙]     │  header: active workspace (color dot, name), menu ▾ (lists every workspace to switch — named first, then Unsorted, current checked, ones open in another window disabled, max 15 + "All workspaces…" — then New workspace, Dashboard, Recovery & backup; left-aligned and clamped inside the viewport)
│ ┌──────────────────────────────────────┐ │
│ │ ⌕ Search tabs, workspaces, links…    │ │  focused on open; ⌘⇧K also opens popup here
│ └──────────────────────────────────────┘ │
│ WORKSPACES                        + New  │
│ ● Work            12 tabs  ⟲ 2m   …      │  click = switch; … = open in new window / rename / color / delete
│ ○ Research         7 tabs                │  (active one has ● and is first)
│ ○ Personal         3 tabs                │
│ TABS IN THIS WINDOW (12)   [Suspend others] [Close 2 dupes] │
│ ▸ Group: Docs (3)                        │  tab groups collapsible, group color bar
│   favicon  Title…                 ✕  ⇩   │  click = activate; ✕ close; ⇩ park → saved links
│ SAVED LINKS (4)                   + add  │  click = open as tab; ✕ remove (undo toast)
│ RECENTLY CLOSED (3)                      │
├──────────────────────────────────────────┤
│ ⚠ Recovery available · Restore…          │  only when recovery:pending or last gen newer than tracked state
└──────────────────────────────────────────┘
```
Behaviour
- Typing in search filters all sections; results list shows hits across
  kinds with kind badge; ↑↓ navigate, Enter opens/switches, Esc clears,
  Esc again closes popup.
- Switching shows an inline progress row ("Switching to Research… 8/20")
  driven by `op.status` polling every 100 ms while an op exists; buttons
  disabled during op; errors render inline (busy/conflict text).
- New workspace: inline form (name, color swatches) with a radio group:
  "Empty workspace" (default) or "Save this window's tabs" (moves the window's
  tabs into the new workspace, which becomes active here). The group is hidden
  when there is no window (dashboard); the workspace is then empty.
- Delete workspace → immediate, with 8 s undo toast (trash.restore).
- Keyboard: `/` focuses search, `1–9` switch to nth workspace when search
  is empty, `n` new workspace, `s` open / close side panel (the header button
  reads "Close side panel" while this window's panel is open; the worker
  publishes the open windows in `chrome.storage.session` `sidepanel:open`).
- Keyboard path: a tab row's "..." menu has "Move to workspace...", a second menu level (named
  first, then Unsorted of other windows, the active workspace excluded, "Back" first; Escape or
  Back returns) that runs the same command. Disabled menu items stay focusable and do nothing.
- Drag a tab row onto a workspace row (popup and side panel) to move the tab
  into that workspace (`tabs.moveToWorkspace`; toast "Moved to <workspace>"):
  when the workspace is open in another window the tab moves to the end of
  that window (it stays open; auto-save follows the move); otherwise it is
  appended to the workspace's saved tabs and closed. Pinned tabs and blank or
  unrestorable addresses are refused; the worker answers `busy` while a switch
  runs in the tab's window or on the target. The window's active workspace and
  rows while a switch runs do not accept the drop. Dropping on Saved links
  still parks the tab as a link (same as `p`; toast "Parked"), and `p` stays
  the keyboard path for parking.

## Side panel (min 320 px wide, full height)
Same sections as the popup, stacked with sticky section headers and more
room: workspaces as cards (name, color, tab count, last active), the tab
list (no drag reorder; the browser owns tab order), saved links with drag from
the tab list. Header has "Pin" hint removed (native). Opens via toolbar
button menu, popup button (`sidePanel.open` inside the click handler) or
command `toggle-side-panel`.

## Recovery page (`recovery.html`, opened in a tab)
- Section "Interrupted switch" when `recovery:pending`: shows from/to
  names, the frozen incoming tab list and the saved outgoing snapshot;
  actions: "Open incoming in new window", "Dismiss".
- Section "Session snapshots": generations list (time, windows, tab
  count); expand to see tabs; "Restore into new window"; "Export JSON".
- Section "Quarantined records" (`corrupt:*`): count + "Download" +
  "Delete".
- Section "Trash": workspaces/links with restore/purge.
- Section "Backup and export": JSON backup and bookmarks HTML export.
- Section "Import backup": the shared `ImportBackup` component
  (`src/ui/sections/ImportBackup.tsx`), the same as in Options › Data.

## Options page, Data section (`options.html#data`)
- Group "Backup": export JSON backup and bookmarks HTML (strip query strings
  option).
- Group "Import backup" right after the export buttons: `ImportBackup`
  (Merge / Replace radios, default Merge; file picker; a confirmation step
  naming the file: "Import" for merge, a two-step "Replace now" for replace;
  then `backup.import` with the parsed file and the mode, and a result line
  with the counts and warnings). A failed earlier import (`import:failed`)
  shows above it with Dismiss. The same component is on the recovery page.
- Group "Import bookmarks" right after "Import backup" (lazy chunk inside Data; the hash
  `#bookmarks` is an alias that opens Data and scrolls here): folder picker, destination (Quick links / One workspace / One
  workspace per folder); workspace destinations add a radio pair "Open as tabs when the workspace
  is opened" (default, `as: "tabs"`) / "Keep as saved links"; hidden for Quick links. "Remove
  bookmarks permission" shows whenever the permission is granted; a hint "Select folders or
  bookmarks above to import" sits beside the disabled Import button while nothing is selected.
- "Save all workspaces as bookmark folders" button in the Backup group, and "Save as bookmarks
  folder" in each named workspace's menu (before Rename): creates Other bookmarks > Tabitat >
  <name> (suffix " (2)", … when taken; never merges), requests the optional `bookmarks`
  permission in the click, toasts "Saved N bookmarks to Tabitat/<name>".
- Groups "Backup reminder", "Storage and trash", "Reset all settings".

## Badge
Action badge text = first letter/emoji of the active workspace for the
focused window, badge color = workspace color; cleared for Unsorted.
Title tooltip: "Tabitat — <workspace>".

## Components (src/ui/components)
`WorkspaceRow`, `WorkspaceForm`, `TabRow`, `TabGroupHeader`,
`SectionHeader`, `SearchBox`, `ResultRow`, `Toast` (+ `useUndoToast`),
`ProgressRow`, `EmptyState`, `IconButton`, `Kbd`. Each ≤ 120 lines,
no external UI libs.

## Accessibility
Roles (Phase 5): the workspace, tab, saved-link and recently-closed lists are `grid`/`row`/`gridcell` (primary cell + an "Actions" cell; ←/→ between cells, ↑/↓/Home/End between rows) with roving tabindex; search results stay `listbox`/`option` (combobox pattern); buttons have
labels; focus ring visible; color is never the only signal (name text +
dot). Respect `prefers-reduced-motion`.

Deliberate deviations from the ARIA Authoring Practices grid pattern: Home and End move between
rows (to the first or last row's primary cell), not between cells. Each row has one actions cell;
inside it →/← move between its buttons, ← on the first button returns to the primary cell and →
on the last stops. This simplifies the APG "widget mode" (Enter/Escape to enter and leave a cell).
On the dashboard workspace cards, ←/→ move to the neighbouring card and ↑/↓ to the card above or
below (the column count comes from the layout); the card menu opens with Shift+F10 or ContextMenu.
Deleting the last row of a list moves focus to the section heading (or to the search box when the
list had no heading). The options confirmation is an inline `group`, not a modal dialog: focus goes
to Cancel and Escape cancels.

## Performance
Popup JS ≤ 40 KB gz; first paint ≤ 100 ms measured in Playwright
(`performance.timing` + visible workspace list); no layout shift when
tabs load (reserve heights).
