# UI polish review triage (dashboard, popup, side panel, icon)

Reviewers: Codex GPT-6 (`ui-review-codex.md`, with the screenshots attached) and Gemini 3.8
Flash High (`ui-review-gemini.md`, sources + a textual description; image reading unconfirmed).
Trigger: the customer's verdict after manual QA that the dashboard "doesn't look very good".
Decisions are design calls made in the main session; both reports are kept in full.

Legend: ✅ accepted · ➖ accepted with a different fix · ⏭ deferred · ❌ rejected.

| # | Finding (C = Codex, G = Gemini) | Decision | Fix |
|---|---|---|---|
| C2.1 / G2.1 | Default wallpaper is the pastel "aurora" in both themes; dark cards clash with it | ✅ | New default preset `auto`: `mist` in light, `slate`-like dark gradient in dark. Stored explicit choices untouched. |
| C2.2 vs G2.2 | Card surface: opaque `--bg-elev` (C) vs frosted glass with `backdrop-filter` (G) | ➖ | Opaque `--bg-elev`, 1 px `--border`, 12 px radius, soft shadow. Blur costs paint time on a page that must paint in < 50 ms and looks muddy on image wallpapers. |
| C2.3–2.5 / G2.3 | Clock card, detached search, floating Customize | ✅ | One top bar: clock as text (time 32 px, date 13 px), search centred (max 560 px, 40 px tall, one border, no nested surfaces), Customize as a 32 px icon button. Wraps below 760 px. |
| C2.6 / G2.6 | Grid: equal auto-fill columns, tallest widget sets the row | ✅ | 3 columns ≥ 1040 px (workspaces spans two), 2 columns 720–1039, 1 below; no dense flow; saved widget order kept. |
| C2.7 / G2.4 | Workspaces card unbounded with many workspaces | ✅ | Title "Workspaces (N)"; body max-height 320 px with internal scroll (`overscroll-behavior: contain`), focused card scrolled into view; card tiles min 200 px. |
| C2.8 / G2.5 | Workspace card information: truncation, no status, 0-tab noise | ✅ | Title 14 px, meta 12 px, status text ("Current", "Other window"); 0-tab cards dimmed; "Other windows" group (Unsorted of other windows and workspaces open elsewhere) listed after the rest under a small heading. No collapsing (keeps search and keyboard simple). |
| C2.9 | Collapsible "Empty workspaces (N)" group above eight items | ⏭ | Grouping without collapsing for now (above). |
| C2.10 / G2.7–2.8 | Uppercase tracked headers; boxed scope switch | ✅ | Sentence-case 13 px semibold titles (CSS only, accessible names unchanged); segmented scope control without the outer box. |
| C2.11 | Universal 220 px heights; notes form looks raw | ✅ | Per-widget min-heights; textarea on `--bg-sunken` with `--border-input`. Notes stay editable by default (preview toggle exists). |
| C2.12 / G2.9 | Quick-link tiles | ✅ | `minmax(84px, 1fr)` tiles, 40 px icon disc, two-line clamped titles, grid max-height 300 px with scroll. |
| G2.10 | Omnibar styling | ➖ | Covered by the top-bar search. |
| G2.11 | Dark token tweaks (`--bg-elev`, `--border`, `--bg-hover`) | ⏭ | Tokens are shared by every surface and were contrast-audited in Phase 5; not changed in a polish pass. |
| G2.12 | Pomodoro timer 34 px; textarea rhythm | ✅ | Included. |
| C3.P1 / G3.P1 | Popup header: redundant search icon, workspace trigger truncation | ✅ | Icon removed (the search box is right below); trigger `flex: 1` with ellipsis; header 40 px. |
| C3.P4 / G3.P3 | "Close 0 dupes" shown as a dead button | ✅ | Rendered only when the count is > 0 (popup footer and side panel toolbar). |
| C3.P3 / G3.P4 | Section headers | ✅ | Sentence case 12 px semibold, counts in a muted badge. |
| C3.P2, C3.P5 | Row density, empty states | ⏭ | Rows are 30 px already; empty states are one line + one action. |
| C3.S1 / G3.S1 | Side panel two-column cards at 400 px | ➖ | Workspaces as rows in the side panel (same component as the popup, `card` off); the dashboard keeps cards. Card two-dimensional navigation stays for the dashboard. |
| C3.S2 | Side panel workspace list height | ✅ | `max-height: min(320px, 35vh)` with scroll; active row kept visible. |
| C3.S5 | Duplicate Dashboard footer link | ✅ | Footer link removed (header has the dashboard button); recovery banner stays outside the scroll area. |
| G3.P2 / G5.1 | Tab-group bracket as inset shadow; accent top border pokes past the card radius | ✅ | `border-left` bracket; cards clip the accent bar (`overflow: hidden`). |
| G3.S3, G3.S4 | Bulk actions into a menu; accordion rows | ⏭ | Later; not needed for 1.0. |
| C5.1 | `.wsGrid` 180 px min overridden by `.cards` 140 px (equal specificity, order-dependent) | ✅ | Verified. One owning selector. |
| C5.2 / G5.2 | Search wrapper end caps; skeleton 40 px vs input height | ✅ | Removed with the top bar; skeleton height = input height. |
| C5.3 | Collection length pushes later widgets | ✅ | = height cap. |
| C5.4 | "Unsorted (another window)" derived from inactivity, not ownership | ✅ | Verified. Label from `elsewhere`; otherwise "Unsorted (not open)". |
| C5.5 / G5.5 | Todo "N left" hidden until something is done; "Clear done" in accent | ✅ | Verified. Count always shown; Clear done muted. |
| G5.3 | Double ellipsis next to the "..." button | ✅ | Title gets `min-width: 0` and the actions cell a fixed width. |
| G5.4 | Active workspace name three times in the popup | ❌ | Header (current), list (selected row) and "Tabs in this window" are different things; the tabs header does not repeat the name. |
| G5.6 | Clock lacks card chrome | ➖ | Clock leaves the card entirely (top bar). |
| C4 / G4 | Icon: a single grey fails on one toolbar; B2 (slate) best grey, with a light keyline for the dark toolbar; blue accent preferred for discoverability; geometry and a pixel-snapped 16 px master | customer | Presented; see the closing message. |
