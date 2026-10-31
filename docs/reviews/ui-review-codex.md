## 1. Diagnosis

The dashboard’s main weakness is composition: it gives every widget similar visual weight, but handles neither sparse demo data nor a large workspace collection well.

1. **Dark cards on a bright pastel canvas.** The wallpaper dominates attention; translucent charcoal cards become slightly purple and feel disconnected from the popup and side panel. A good default uses a subdued, theme-aware background and solid, predictable surfaces.  
   Sources: `src/entrypoints/dashboard/wallpaper.ts`, `src/ui/widgets/widgets.module.css`.

2. **The clock receives more prominence than the primary task.** A 48px clock occupies a large standalone card while search is a thin strip floating beside it. A good header combines compact time/date, a substantial search field, and Customize in one aligned surface.  
   Sources: `src/ui/widgets/Clock.tsx`, `src/entrypoints/dashboard/dashboard.module.css`.

3. **The grid distributes width without considering content.** Three equal columns give workspaces too little room. The tallest widget determines when the next row starts; in the customer screenshot, the workspace column consumes the page while adjacent space sits unused. A good layout gives workspaces more width and bounds collection height.  
   Source: `src/entrypoints/dashboard/dashboard.module.css`.

4. **Workspace cards sacrifice names to decoration and metadata.** Colored top borders, dots, menus, timestamps, and nested padding leave “Product …” and “6 tabs · 5 m…”. A good workspace item prioritizes its full name, keeps counts readable, and relegates timestamps to secondary information.  
   Sources: `src/ui/widgets/WorkspacesWidget.tsx`, `src/ui/components/rows.module.css`.

5. **Nineteen workspaces become nineteen equally prominent destinations.** Empty projects and repeated “Unsorted (another window)” entries compete with the active workspace. A good collection distinguishes named workspaces, empty workspaces, and other windows without hiding access to any of them.  
   Sources: `src/ui/components/WorkspaceRow.tsx`, `src/ui/widgets/WorkspacesWidget.tsx`.

6. **Spacing is simultaneously cramped and wasteful.** Tiny uppercase headings and crowded scope switches sit above large unused card interiors. The universal 220px minimum exaggerates the Pomodoro card’s emptiness. Good spacing follows content, with consistent headers and widget-specific height reservations.  
   Sources: `src/ui/widgets/widgets.module.css`, `src/entrypoints/dashboard/dashboard.module.css`.

7. **Surface styling lacks a consistent hierarchy.** Search has nested backgrounds, notes look like a raw form, and Customize occupies its own otherwise empty row. The popup and panel feel more coherent because they use a restrained surface system. The dashboard should share that language, with slightly more breathing room.  
   Sources: `src/ui/widgets/SearchWidget.tsx`, `src/ui/widgets/widgets.module.css`, `src/entrypoints/dashboard/App.tsx`.

## 2. Prioritized dashboard polish plan

**Decisions:** theme-aware default wallpaper; opaque cards; one shared clock/search/Customize header; bounded workspace scrolling with visible counts and explicit grouping.

All dimensions below are CSS pixels. Scope dashboard overrides so the 360px popup does not inherit dashboard spacing.

| Priority / element | Exact change | Why | Risk |
|---|---|---|---|
| **1. Wallpaper** | Add a **Theme default** preset resolving through CSS variables. Light: `linear-gradient(135deg,#edf4f7,#eeebf7 55%,#f7edf2)`; dark: `linear-gradient(135deg,#171d26,#202131 55%,#27212b)`. Follow both explicit theme and system theme. Keep Aurora as an explicit choice. | Retains personality while reducing competition with content. | **Medium:** preserve existing explicit wallpaper selections; do not silently reinterpret every stored Aurora choice. |
| **2. Card surfaces** | Replace `.card`’s 92% color mix with `background:var(--bg-elev)`. Dashboard radius `10px`; retain `1px solid var(--border)` and existing subtle shadow. Use the same opaque surface for the top bar; remove its blur/scrim layering. | Predictable contrast on every wallpaper; consistent with other extension surfaces. | **Low:** less wallpaper visible through cards, deliberately. |
| **3. Shared top bar** | Move Customize into `.top`; remove its separate `.bar` row. Use `grid-template-columns:minmax(180px,240px) minmax(0,1fr) auto; gap:24px; padding:16px; align-items:center`. Below `760px`, place search on a second full-width row. Handle disabled clock/search without empty tracks. | One clear entry point; removes floating controls and wasted vertical space. | **Medium:** conditional widget visibility and dropdown positioning. |
| **4. Clock and Customize** | Within the top bar, remove Clock’s card chrome and padding. Time `36px/1.1`, weight `400`, tabular numerals; date `13px`; greeting `12px`. Customize: height `32px`, horizontal padding `12px`, label `12px`, solid surface. | Time becomes useful context rather than the dominant widget. Customize remains discoverable. | **Low:** local presentation changes. |
| **5. Search** | Add a dashboard variant to SearchBox: outer margin `0`, input height `44px`, radius `8px`, padding `0 44px 0 36px`. Remove `.searchBox` background/shadow; retain one input border using `--border-input`. Dropdown width follows input. | Eliminates the visible outer “rail”; provides a properly sized primary control. | **Low:** ensure popup margins remain unchanged. |
| **6. Dashboard grid** | Retain `max-width:1100px`, use `padding:24px` and `gap:16px`. At viewport widths ≥`1040px`: `repeat(3,minmax(0,1fr))`, workspace widget spans two columns. `720–1039px`: two columns, workspaces spans both. Below `720px`: one column. New-install order: Workspaces, Quick links, Todos, Notes, Pomodoro. Preserve saved ordering; avoid `grid-auto-flow:dense`. | Gives names useful width and makes the extension’s core function primary. | **Medium:** custom ordering can leave gaps; preserve DOM/focus order rather than visually backfilling them. |
| **7. Workspace viewport** | Title becomes `Workspaces (N)`. Set collection `max-height:280px; overflow-y:auto; overscroll-behavior:contain; scrollbar-gutter:stable; padding:2px`. Grid: `repeat(auto-fit,minmax(min(100%,260px),1fr))`, gap `8px`; items minimum `56px`. Keep header/New outside scrolling content. | Roughly four to five rows remain visible, rather than an unbounded wall. Counts communicate the full collection. | **Medium:** focus must scroll into view; menus must escape the scroll viewport rather than be clipped. |
| **8. Workspace information** | Item layout: dot `10px`, flexible title column, menu `26px`; gap `8px`, padding `8px`. Use title `14px/20px`, metadata `12px/16px`. Show count and explicit `Current`/`Other window` status; move saved-time detail to accessible secondary disclosure. Apply active background `--bg-active` plus a `3px --accent` inset marker. | Names and useful state survive; active state no longer depends on a filled dot and font weight. | **Medium:** preserve existing switching semantics and keyboard actions. |
| **9. Empty and Unsorted grouping** | Keep active workspace visible even with zero tabs. Group inactive, zero-tab named workspaces under expandable `Empty workspaces (N)` when the collection exceeds eight items. Label each `0 tabs`, not disabled styling. Group non-current Unsorted entries under `Other windows (N)`; show `Unsorted`, a separate window-status line, tab count, and one preview title. Retain “Name workspace”. | Removes repetitive visual noise without deleting or making empty projects appear unusable. | **Medium:** derive groups from real workspace kind/ownership; search must still include collapsed items, and roving indexes must follow visible items. |
| **10. Widget headers and controls** | Dashboard headings: sentence case, `13px/18px`, weight `600`, `--fg`, no letter spacing. Header padding `12px 16px`; body padding `12px 16px 16px`. Move scope switches to a separate body toolbar: minimum height `28px`, text `12px`, wrapping allowed; preserve full accessible workspace name. Todo input height `32px`. | Restores hierarchy and stops title, scope, and Preview competing in one narrow line. | **Low–medium:** shared Card needs a dashboard-only toolbar slot or modifier. |
| **11. Content heights and notes** | Replace universal `min-height:220px` with widget-specific reservations; Pomodoro `min-height:160px`, notes editor `min-height:160px`, collection cards content-driven with caps. Give lazy placeholders matching widget dimensions. Default notes to rendered preview, with explicit `Edit`/`Done`; preserve existing preference if one exists. | Reduces artificial blank space and makes notes read as content instead of unfinished markup. | **Medium:** placeholder sizing, edit focus, and save-state visibility. |
| **12. Quick links** | Grid `repeat(auto-fill,minmax(88px,1fr))`, gap `8px`; tile `min-height:88px; height:auto`; icon container `32px`. Allow two title lines at `12px/16px` with line clamp and full accessible name. Bound large collections at `288px` with scrolling. | Actual customer link titles become identifiable; quick links cannot become the next runaway widget. | **Low–medium:** preserve visible keyboard focus and menu access inside scrolling content. |

**Files:** priorities 1–6 chiefly affect `src/entrypoints/dashboard/{App.tsx,dashboard.module.css,wallpaper.ts}` and `src/ui/widgets/{Clock.tsx,SearchWidget.tsx,widgets.module.css}`. Priorities 7–9 affect `src/ui/widgets/WorkspacesWidget.tsx` and `src/ui/components/{WorkspaceRow.tsx,rows.module.css}`. Priorities 10–12 affect `src/ui/widgets/{Card.tsx,Todos.tsx,QuickLinksGrid.tsx,widgets.module.css}`.

**Contrast:** keep the existing functional palette from `src/ui/theme.css`. Calculated against the proposed opaque card surfaces:

| Use | Light | Dark |
|---|---|---|
| Secondary text | `#5f6672` on `#ffffff`: **5.78:1** | `#959ca8` on `#212329`: **5.68:1** |
| Action text / focus | `#2560c8` on `#ffffff`: **5.86:1** | `#7aa7ff` on `#212329`: **6.58:1** |
| Input boundary | `#808792` on `#ffffff`: **3.62:1** | `#6c7480` on `#212329`: **3.33:1** |

Keep weaker `--border` values for decorative separators only. Essential control outlines use `--border-input`; workspace colors remain supplemental to text/state indicators. No text needs to sit directly on the new gradients.

## 3. Popup and side panel

### Popup — 360 × 540

| Element | Exact change | Why | Risk |
|---|---|---|---|
| **Header** | Remove redundant Search icon while the search field is permanently visible; retain `/`. Keep header `44px`, icon buttons `28px`, workspace trigger `flex:1; min-width:0`; name ellipsizes within it. | More room for workspace identity without increasing height. | **Low:** retain existing search autofocus. |
| **Workspace density** | Keep `30px` workspace rows and `13px` names. Show tab count inline; move saved age out of the always-visible row. Reserve menu `26px`, shortcut badge `16px`. | Names win space over low-value timestamps. | **Low:** retain age in accessible details/menu. |
| **Section headings** | Use sentence case, `12px/16px`, weight `600`; header minimum `30px`, horizontal padding `12px`, count in `--fg-muted`. | Less visual shouting and a tighter rhythm. | **Low:** maintain clear separation between sections. |
| **Footer/actions** | Set footer `flex:0 0 40px`. Show “Close duplicates” only when count >0; otherwise expose status in the actions menu. Keep “Suspend others” as the main utility action. | Removes a large disabled control from scarce space. | **Low:** action appearance changes as duplicate count changes. |
| **Empty states** | Use `padding:12px`, gap `4px`, title `13px`, hint `12px`; one contextual action, no illustration. | Empty sections remain informative without consuming the viewport. | **Low:** distinguish an empty collection from an empty search. |

Sources: `src/ui/sections/{Header.tsx,sections.module.css}`, `src/ui/components/{rows.module.css,controls.module.css}`, `src/entrypoints/popup/popup.module.css`. Additional inspected source: `src/ui/components/misc.module.css`.

### Side panel — 400px wide

| Element | Exact change | Why | Risk |
|---|---|---|---|
| **Workspace grid** | Prefer one column at 400px: `grid-template-columns:minmax(0,1fr)`, items minimum `52px`, padding `8px 12px`. If retaining an optional two-column view, require at least `220px` per card. | Workspace names become readable; avoids another compressed card wall. | **Low:** fewer simultaneous cards, offset by better scanning. |
| **Large collections** | Use the dashboard’s grouping and counts; workspace viewport `max-height:min(320px,35vh)`. Keep active workspace visible and support scrolling focused items into view. | Tabs remain reachable even with 19 workspaces. | **Medium:** nested scrolling and menu clipping require care. |
| **Header and sections** | Header `44px`, search `32px`; section headers `32px`, sentence case, `12px`, weight `600`, padding `0 12px`. Retain the dashboard shortcut in the header. | Consistent hierarchy with popup; preserves space for actual tabs. | **Low:** scope to panel where necessary. |
| **Tabs and utilities** | Retain two-line tab rows at `40px`; title `13px`, domain `11px`. Put zero-result duplicate status in the section menu; use a `28px` utility toolbar only when actionable controls exist. | Domain context is useful here; disabled utilities are not. | **Low:** retain all actions through the menu. |
| **Bottom area and empty states** | Remove the duplicate Dashboard footer link if the header shortcut remains. Use compact, left-aligned empty states: `12px` padding, title `13px`, hint `12px`, one action. Keep recovery outside the scrolling main area and prevent it from shrinking. | Reclaims persistent vertical space while keeping recovery discoverable. | **Low–medium:** verify recovery and lower accordions remain reachable. |

Sources: `src/entrypoints/sidepanel/sidepanel.module.css`, `src/ui/sections/{Header.tsx,sections.module.css}`, `src/ui/components/{rows.module.css,controls.module.css}`.

## 4. Icon feedback

**Best unchanged grayscale compromise: B2, slate.** Its body remains more visible on Chrome’s dark toolbar than B1/B3, while its white page and selected tab remain clear. B4 is strong on dark surfaces but loses its outer silhouette on light surfaces. B5 adds a useful accent but does not satisfy a strictly grayscale direction.

However, **none of the unchanged variants has equally strong outer-boundary contrast on both toolbars**:

- B2 `#5f6672` against light toolbar `#f1f3f4`: **5.20:1**.
- B2 against dark toolbar `#35363a`: **2.09:1**.
- B2 white interior against its body: **5.78:1**.
- B1 body against dark toolbar: only **1.17:1**.

The interior keeps the icon recognizable, but the dark-toolbar silhouette needs improvement.

**Recommended grayscale production version:** B2 body with a light outer keyline, `#e3e5e9`, approximately **1 physical pixel at the 16px export**. On light chrome the slate body supplies contrast; on dark chrome the keyline supplies it (**9.57:1**). Keep this as an icon-specific treatment rather than adding outlines to the whole UI.

| Geometry | Concrete adjustment |
|---|---|
| **Tab spacing** | Existing 22-unit tabs have only 3-unit gaps—just `0.375px` at 16px. For the large master, use widths `20`, x positions `28/54/80`: balanced 6-unit gaps. |
| **Tab/page gap** | Existing 6-unit gap becomes `0.75px` at 16px. Increase to `8`: page `y48`, `h52`, retaining bottom at `100`. |
| **Corner radii** | Retain body `rx18` and page `rx8`; reduce tab radius from `4` to `3` so they read more like tabs than pills. |
| **Centering** | Body and interior are already horizontally centered at x64. Preserve that. Judge vertical optical balance at actual export sizes; no arbitrary global offset is justified by this sheet. |
| **Fill versus stroke** | Retain filled body/page construction. A thin outline-only icon would lose presence at 16px. Use stroke only for the adaptive outer keyline. |
| **16px master** | **Yes, draw separately.** Start with body `(2,2,12,12)`, radius `2`; page `(4,7,8,5)`, radius `1`; tabs at x`4/7/10`, y`4`, size `2×1`. Snap edges to pixels; distinguish the middle tab by brightness. Tune the outline directly at 16px rather than scaling the 128px stroke. |

A gray toolbar icon can work: its stable silhouette matters more than joining the surrounding color competition. The risk is that this particular shape resembles a generic browser window. Keep the selected middle tab unmistakable.

At **128px/store size**, gray is restrained but less distinctive. If grayscale is the customer’s requirement, use the same mark with stronger body/interior separation and let the listing artwork provide identity. If a small color exception is acceptable, B5’s selected-tab accent is a reasonable store variant; it should remain recognizably the same icon.

## 5. Likely bugs and implementation defects

| Finding | Assessment and source |
|---|---|
| **Dashboard workspace minimum width appears not to take effect.** | The demo visibly fits two cards inside a roughly 340px widget, although `.wsGrid` declares a `180px` minimum. The element also receives `.cards`, which declares `140px` at equal specificity. **Likely cascade/import-order conflict or screenshot/build mismatch.** Give one dashboard selector ownership of grid columns. Sources: `src/ui/widgets/WorkspacesWidget.tsx`, `src/ui/widgets/widgets.module.css`, `src/ui/components/rows.module.css`. |
| **Search has visible extra end caps.** | Confirmed double-surface structure: SearchWidget’s elevated wrapper surrounds a sunken SearchBox with horizontal margins. Looks like an accidental inset rather than intentional framing. Source: `src/ui/widgets/SearchWidget.tsx`; additional inspected source: `src/ui/components/SearchBox.module.css`. |
| **Collection length can push every later dashboard widget far down.** | Confirmed unbounded workspace rendering combined with normal grid row sizing. This is a responsive/content-scaling defect, not missing user data. Sources: `src/ui/widgets/WorkspacesWidget.tsx`, `src/entrypoints/dashboard/dashboard.module.css`. |
| **“Unsorted (another window)” is derived from inactivity, not ownership.** | `WorkspaceRow` selects that name whenever an Unsorted workspace is not active; it does not consult `elsewhere` for the name. The label can therefore imply a live other window without establishing one. Source: `src/ui/components/WorkspaceRow.tsx`. |
| **Todo remaining count disappears when nothing is completed.** | The customer’s unchecked tasks have no count because the entire footer is conditional on `doneCount > 0`. Render the remaining count independently; condition only “Clear done”. Source: `src/ui/widgets/Todos.tsx`. |

The seeded globe favicons, Markdown editing view, and visible popup focus ring are not sufficient evidence of bugs. The recovery banner is a legitimate state, not a styling error. No options-page screenshot was supplied, so its visual quality cannot be assessed here.

*Review based on supplied screenshots and source inspection. No builds or tests run; no files changed.*