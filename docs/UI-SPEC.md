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
│ ● Work ▾                 [▯ side] [⚙]    │  header (40 px; no search button, the box is right below and `/` focuses it): active workspace (trigger takes the free width, name ellipsizes) (color dot, name), menu ▾ (lists every workspace to switch — named first, then Unsorted, current checked, ones open in another window disabled, max 15 + "All workspaces…" — then New workspace, Dashboard, Recovery & backup; left-aligned and clamped inside the viewport)
│ ┌──────────────────────────────────────┐ │
│ │ ⌕ Search tabs, workspaces, links…    │ │  focused on open; ⌘⇧K also opens popup here
│ └──────────────────────────────────────┘ │
│ Workspaces (3)                    + New  │  section headers: sentence case 12 px / 600 (CSS), count in a muted badge
│ ● Work            12 tabs  ⟲ 2m   …      │  click = switch; … = open in new window / move up / move down / rename / color / delete
│ ○ Research         7 tabs                │  (stable `ws:index` order, named first then Unsorted; the active one is highlighted in place; keys 1–9 = the named ones in this order)
│ ○ Personal         3 tabs                │
│ Tabs in this window (12)                 │
│ ▸ Group: Docs (3)                        │  tab groups collapsible, group color bar
│   favicon  Title…                 ✕  ⇩   │  click = activate; ✕ close; ⇩ park → saved links
│ Saved links (4)                   + add  │  click = open as tab; ✕ remove (undo toast)
│ Recently closed (3)                      │
├──────────────────────────────────────────┤
│ ⚠ Recovery available · Restore…          │  only when recovery:pending or last gen newer than tracked state
│ Tabitat     [Suspend others] [Close 2 dupes] │  footer 40 px; "Close N dupes" only when N > 0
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
- Keyboard: `/` focuses search, `1–9` switch to the Nth named workspace (stable order) when search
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
room: workspaces as rows (the popup's `WorkspaceRow`, not cards; the list scrolls past
`min(320px, 35vh)` and the active row is scrolled into view when the panel opens), the tab
list with host lines (no drag reorder; the browser owns tab order; a tab group's bracket is a
2 px left border), a toolbar with "Suspend others" and, only when there are any, "Close N dupes",
saved links with drag from the tab list. The header's grid button opens the dashboard (no footer
link); the recovery banner sits below the scroll area. Header has "Pin" hint removed (native).
Opens via toolbar button menu, popup button (`sidePanel.open` inside the click handler) or
command `toggle-side-panel`.

## Dashboard (`dashboard.html`; also the new tab page)
```
┌──────────────────────────────────────────────────────────────────────┐
│ 20:07            [⌕ Search tabs, workspaces, links…   /]        [⚙] │  top bar
│ Saturday 14 November                                                 │
├──────────────────────┬───────────────────────────────────────────────┤
│ Quick links    + Add │ Workspaces (3)                          + New │  ≥ 1040 px: 3 columns,
│  ◯    ◯    ◯         │ ┌──────────┐ ┌──────────┐ ┌──────────┐        │  workspaces spans two
│ Mail Cal  Docs       │ │● Work   …│ │○ Research│ │○ Trip   …│        │
│                      │ │Current · │ │4 tabs ·  │ │0 tabs    │        │
├──────────────────────┼──────────────────┬────────────────────────────┤
│ Todos  [Global|Work] │ Notes            │ Pomodoro                   │
└──────────────────────┴──────────────────┴────────────────────────────┘
```
- Top bar: `grid-template-columns: auto 1fr auto` (named areas): the clock as text (time 32 px,
  date 13 px, greeting 12 px; no card), the search (one 40 px input, max 560 px, centred; results
  dropdown below it) and Customize (32 px icon button, `aria-label` and tooltip "Customize").
  Below 760 px the clock and Customize share the first row and the search takes the second. A
  hidden clock or search (Customize toggles) leaves no empty track. Over any wallpaper but the
  default the bar sits on a scrim of `--bg-elev`.
- Wallpaper: the default preset is `auto` ("Match theme", first in the picker), resolved at render
  time from the effective theme (`settings.theme`, or `prefers-color-scheme` for "system"): `mist`
  in light, `graphite` in dark. Explicit choices (presets, colours, images) are kept as stored.
- Grid: `repeat(3, minmax(0, 1fr))` from 1040 px with the workspaces card spanning two columns,
  two columns from 720 px (workspaces takes the full row), one below; saved widget order, no
  dense flow, cards aligned to the top.
- Cards: opaque `--bg-elev`, 1 px `--border`, 12 px radius, `--shadow-card`; header 12 × 16 px
  padding, title in sentence case 13 px / 600; the Global | workspace scope switch is a segmented
  control on a sunken track. Per-widget min-heights (quick links 140, todos 160, notes 200,
  pomodoro 140, workspaces 180 px); each lazy card's skeleton has the same height.
- Workspaces: title "Workspaces (N)"; the body scrolls past 320 px (`overscroll-behavior:
  contain`; the focused card is scrolled into view). Cards (`minmax(200px, 1fr)`): name 14 px /
  600, a 12 px muted line with the status ("Current", "Other window"), tab count (or an Unsorted
  card's tab preview) and last save; the colour bar is clipped by the card radius. Cards with no
  tabs (not this window's) have the dot, bar and name at 70 % opacity (the meta line keeps its
  contrast). Workspaces open in another window (named ones and other windows' Unsorted) follow
  under a 12 px heading "Other windows", as a second grid with its own label and roving tab stop.
  Unsorted is named "Unsorted" (this window), "Unsorted (another window)" or "Unsorted (not open)".
- Quick links: `minmax(84px, 1fr)` tiles with a 40 px icon disc and two-line titles; the grid
  scrolls past 300 px. Todos always show "N left"; "Clear done" (muted, accent on hover) only
  when something is done. Notes: textarea on `--bg-sunken` with `--border-input`. Pomodoro timer
  34 px.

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
- Groups "Backup reminder", "Storage and trash", then "Delete" (after Storage, before Reset):
  "Delete all workspaces" (`workspace.deleteAll`; inline confirm with the live count: "Move all N
  workspaces to the trash? Open windows keep their tabs; the trash keeps them 30 days."; disabled
  at 0) and "Erase all data" (`data.eraseAll`, then the page deletes the dashboard IndexedDB
  database; inline confirm "Erase everything Tabitat stores on this device? This cannot be undone.
  Export a backup first." with a link that focuses "Export backup"; hint that sync storage is
  not erased). Both show a result line. Finally "Reset all settings".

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
The "Other windows" cards are a second grid (Tab reaches it; arrows stay inside each grid).
Deleting the last row of a list moves focus to the section heading (or to the search box when the
list had no heading). The options confirmation is an inline `group`, not a modal dialog: focus goes
to Cancel and Escape cancels.

## Performance
Popup JS ≤ 40 KB gz; first paint ≤ 100 ms measured in Playwright
(`performance.timing` + visible workspace list); no layout shift when
tabs load (reserve heights).
