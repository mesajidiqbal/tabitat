# Changelog

All notable changes to Tabitat are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

Nothing yet.

## [1.0.0] - 2026-10-31

First release. One build, with the dashboard as the new tab page.

### Added

Workspaces and tabs (popup and side panel)
- Named, colored, ordered workspaces. A workspace is open in at most one window; each window has at
  most one active workspace. Switching saves the outgoing tabs, opens the incoming tabs as
  lightweight placeholders that load when activated, and closes the old ones, as a journaled,
  resumable operation that survives a service worker restart.
- Auto-save of tab changes into the active workspace; windows without a workspace are kept in an
  "Unsorted" workspace. Pinned tabs stay with the window.
- Create a workspace from the current window or empty; rename, recolor, reorder (Move up / Move down
  in the workspace menu), open in a new
  window, delete with undo.
- Tab list with tab groups; park a tab as a saved link (button, key, or drag onto Saved links);
  close with undo.
- Saved links per workspace and a recently closed list (last 50).
- Universal fuzzy search over open tabs, workspace tabs, saved links, quick links, recently closed
  tabs and workspaces.
- Tab suspension: manual per tab and "Suspend others"; optional automatic suspension (off by
  default) after a chosen idle time, skipping pinned, audible and excluded sites.
- Duplicate tab detection with a one-click close and undo; close duplicates across all windows
  from the side panel.
- Toolbar badge with the active workspace.
- Keyboard shortcuts: search, next and previous workspace (assigned by default), suspend other
  tabs and toggle the side panel (Alt+B, Option+B on macOS). Page-level keys: `/` focus search, `n` new workspace,
  `1` to `9` switch workspace, `s` side panel, Esc. Row keys: Enter or Space, F2 rename, Delete,
  `p` park, `z` suspend, Left and Right between cells, Shift+F10 or ContextMenu for the menu.
- Side panel with collapsible Todos, Notes and Pomodoro sections.

Dashboard (new tab page)
- Clock and greeting, universal search with a web search fallback through the browser's default
  search engine, quick links grid, workspace cards, todos and notes (global or per workspace;
  notes render a small markdown subset with no images), pomodoro timer in the service worker with
  notifications.
- Customize panel: widget toggles and order, theme, wallpaper (gradients, colors, or an uploaded
  image of up to 5 MB stored locally in IndexedDB).

Options
- General (theme, tabs restored per switch), Suspension, Sessions, Pomodoro, Shortcuts, Data,
  About.
- Opt-in settings sync through `storage.sync` (settings only, last write wins).
- Bookmarks import into quick links or workspaces, behind the optional `bookmarks` permission.
- Backup reminder (default 30 days) with snooze and turn-off.

Recovery and safety
- Session snapshots of all windows on a timer and before each switch (default 10 kept) and a
  recovery page to restore one into a new window.
- Recovery of interrupted switches, a hint when a window of the last session was not restored after
  a restart, quarantine for records that fail validation.
- Trash for deleted workspaces and links, 30-day retention, restore and empty.
- JSON backup and import (validated and staged; replace mode keeps the previous workspaces in the
  trash; merge mode), and a bookmarks-format HTML export (all data or one snapshot, optional
  query-string stripping).

Onboarding, accessibility, i18n, release
- Welcome tour on first install (workspaces and their limitation, where things live, shortcuts,
  privacy), reopenable from Options, About.
- Grid pattern for the workspace, tab, saved link and recently closed lists; labels and live
  regions for icon-only controls, toasts, progress and errors; visible focus rings; automated axe
  checks in the end-to-end suite.
- All user-facing strings (including worker notifications), the manifest name and description and
  the command descriptions come from `_locales/en`; `npm run i18n` checks keys and placeholders.
- Performance budgets enforced in CI (gzip size per surface and in total).
- Store listing text and screenshots, `PRIVACY.md`, `SECURITY.md`, `COMPATIBILITY.md` and a tag-driven
  release workflow that attaches the zip to the GitHub release.

Data, bookmarks, recovery and other additions
- Options › Data, new group "Delete": "Delete all workspaces" moves every workspace (including
  Unsorted) to the trash (restorable for 30 days; open windows keep their tabs), and "Erase all
  data" removes everything Tabitat stores on this device and restores default settings (settings
  in sync storage are not removed).
- Workspace menu: "Save as bookmarks folder" writes the workspace's tabs and saved links to a new
  folder under Other bookmarks > Tabitat (existing folders are never merged or changed). Options ›
  Data has "Save all workspaces as bookmark folders". Both use the optional `bookmarks` permission.
- Options › Data: bookmarks import moved here from its own section; `options.html#bookmarks` still
  opens it.
- Popup: drag a tab onto a workspace to move the tab into that workspace; dropping on Saved links
  still saves it as a link.
- Options › Data: import a backup (merge or replace) right below the export buttons; the recovery
  page keeps its import section.
- Bookmarks import into workspaces can store the bookmarks as tabs (default, opened with the
  workspace) or as saved links.
- Workspace menu: "Move up" and "Move down" reorder workspaces (the order is the order of the
  `1` to `9` keys).
- New workspaces open on creation when created from the popup or side panel.
- `1` to `9` switch to the Nth named workspace in a stable order (Unsorted workspaces are not
  counted).
- Error banners show the specific reason instead of a generic message.
- Tabs over the restore limit are saved as links, and the toast says so.
- Notes and todos of a deleted workspace are removed when it leaves the trash (purge, Delete
  forever, Empty trash).
- Windows restored late after a browser start are re-matched to their workspace.
- The pomodoro alarm is re-armed at startup.
- Unowned Unsorted workspaces are moved to the trash after startup.
- The recovery hint appears only for windows matched by similarity.
- Favicons are sanitised in the session cache.

### Changed
- New workspaces start empty by default; a radio choice "Save this window's tabs" moves the window's tabs in instead.
- Header menu lists every workspace to switch (max 15 plus "All workspaces…") and opens left-aligned, clamped inside the viewport.
- Popup: the side panel button (and `s`) closes the panel when it is already open.
- Dashboard layout: one top bar (clock as text, centred search, Customize as an icon button);
  opaque cards with sentence-case titles; three columns on wide screens with Workspaces spanning
  two; per-widget heights instead of one fixed height. The Workspaces card shows "Workspaces (N)",
  scrolls past 320 px, states "Current" / "Other window" and lists workspaces open in other
  windows under "Other windows"; quick links show two-line titles; the todo count is always shown.
- Dashboard wallpaper: new default "Match theme" (light or dark gradient following the theme);
  wallpapers chosen before are kept.
- Side panel: workspaces as rows (as in the popup) in a bounded list; the footer Dashboard link is
  gone (the header button stays). Popup and side panel: sentence-case section headers with count
  badges; "Close N dupes" only appears when there are duplicates; the popup header drops the
  search button (the box and `/` remain).
- "Unsorted (not open)" names an Unsorted workspace that no window holds (it used to read
  "Unsorted (another window)").

### Fixed
- Options › Bookmarks: "Remove bookmarks permission" shows whenever the permission is granted, and
  a hint explains the disabled Import button when nothing is selected.
- Saving bookmarks folders: a failure part-way removes the half-written folder and reports it
  ("Nothing was saved to Tabitat/<name>", or "Saved K of N workspaces" for the bulk button);
  exports run one at a time, and Other bookmarks is never guessed by position.
- Pomodoro: the round counter restarts at 1 after a long break.
- Closing a window whose Unsorted workspace has no restorable tabs no longer leaves an empty
  "Unsorted (window …)" entry in the trash.
- Erase all data: no longer stalls the worker when a window changes during the erase; a failed
  restart afterwards is retried like a failed browser start; note, todo and quick link edits still
  pending on open pages are dropped instead of recreating erased records; open windows get their
  Unsorted workspace at once.
- Delete all workspaces saves the open windows' latest tabs into the trash copies, and a retry
  after a failure finishes the job without duplicate trash items.
- Emptying the trash: a retry removes notes and todos an interrupted purge left behind, a note or
  todo saved while its workspace is purged is refused, and notes of a quarantined workspace stay.
- A window restored from a session snapshot starts as Unsorted instead of overwriting a
  workspace; windows restored late no longer take over an Unsorted workspace you switched away
  from, clear the "Recovery available" banner once matched, and add at most one snapshot per burst.
- Unsorted workspaces holding only saved links go to the trash instead of being deleted.
- Move up / Move down keep focus on the moved workspace, accept a list that changed meanwhile,
  and move dashboard cards within their group; New workspace on the dashboard no longer switches
  (and closes) the dashboard tab.
- The dashboard top bar has no scrim over a "Match theme" wallpaper stored in an older format.

### Known limitations

- Closing a tab loses in-page state (scroll position, unsaved forms, history stack). Tabitat
  restores each tab's URL, title, group and order, not live state. Pinned tabs are never closed by
  a switch and are not saved per workspace.
- Automatic suspension cannot see unsaved form input (there are no content scripts), which is why
  it is off by default.
- Importing bookmarks: folders with the same name under the same parent merge into one workspace.
- A todo or quick link edit that failed to save and is shown with a Retry row is lost if you close
  the page before retrying (note drafts are kept).
- Packaged-install alarm clamping (30 s) is not measured; Tabitat never schedules below 30 s.
- No translations other than English yet.

[Unreleased]: https://github.com/mesajidiqbal/tabitat/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/mesajidiqbal/tabitat/releases/tag/v1.0.0
