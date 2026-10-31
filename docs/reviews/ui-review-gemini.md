# Tabitat UI/UX Polish Review & Frontend Design Specification

---

## (1) Diagnosis: Why the Dashboard Reads as Unpolished

1. **Severe Palette & Contrast Mismatch (Dark Theme over Pastel Wallpaper)**  
   * **Element**: Default wallpaper (`src/entrypoints/dashboard/wallpaper.ts#L720` `aurora`) vs dark theme cards (`src/ui/theme.css#L65-L103`, `src/ui/widgets/widgets.module.css#L885`).  
   * **Problem**: In dark mode, near-black solid rounded rectangles (`--bg-elev: #212329` with 92% color-mix) sit atop an Easter-egg pastel gradient (`#a8edea` to `#c3b5f5` to `#fed6e3`). The background overpowers the foreground, creates intense visual vibration along the card borders, and feels like an unstyled theme collision rather than an intentional dark mode.  
   * **Good Version**: The default wallpaper must be theme-aware. In dark mode, default to a deep, low-luminance ambient surface (e.g., slate/charcoal gradient `#181a1f` to `#252830`), with cards rendered as frosted translucent surfaces (`backdrop-filter: blur(16px)` with 80% opacity) that blend softly into the background.

2. **Top-Row Asymmetry & Detached Search Bar**  
   * **Element**: `.top` container, `.clock`, and `.search` (`src/entrypoints/dashboard/dashboard.module.css#L398-L407`, `src/ui/widgets/widgets.module.css#L1094-L1121`).  
   * **Problem**: The top row is an unbalanced `1fr` to `1.4fr` CSS grid. The Clock is an oversized card (time 48px, date, greeting) with heavy vertical height, while the search input sits floating and vertically centered in empty space beside it without visual anchor. Above it floats an isolated `⚙ Customize` pill button. The three elements feel scattered across different visual tiers.  
   * **Good Version**: A unified, cohesive top utility bar: a streamlined clock/greeting on the left, an anchored search omnibar in the center, and the customize trigger integrated cleanly at the right margin.

3. **Workspaces Widget Layout Breakdown with High Item Count**  
   * **Element**: `WorkspacesWidget` and `.wsGrid` (`src/ui/widgets/WorkspacesWidget.tsx#L1438`, `src/ui/widgets/widgets.module.css#L1211-L1215`, `src/ui/components/rows.module.css#L2232-L2256`).  
   * **Problem**: Workspaces are rendered as miniature cards in a 2-column auto-fill grid (`minmax(180px, 1fr)`). At ~320px column width, workspace names with more than 8–10 characters aggressively truncate (e.g., `"Product ..."` and `"Espresso..."`), creating an ugly double-ellipsis next to the `...` menu button (`"Product ...  ..."`). When a user has 19 workspaces, the card height balloons to over 1000px, destroying the masonry grid balance, pushing Todos/Notes into second-screen obscurity, and leaving the bottom right completely empty.  
   * **Good Version**: The Workspaces widget should cap its height (e.g. `max-height: 380px`) with an internal smooth scrollbar, and display workspaces as clean, single-line horizontal rows (color dot, full workspace name, tab count badge, and menu button), identical to the list view in the popup.

4. **Grid Imbalance and Uncontrolled White Space**  
   * **Element**: `.grid` layout (`src/entrypoints/dashboard/dashboard.module.css#L432-L436`).  
   * **Problem**: The dashboard uses `repeat(auto-fill, minmax(min(100%, 320px), 1fr))` with `align-items: start`. Because widgets vary wildly in vertical rhythm (Quick Links is ~180px, Workspaces is 1000px+, Notes is 260px, Pomodoro is 200px), cards form an awkward jagged "staircase" layout that leaves a massive visual void in the bottom-right quadrant of standard 1280x800 screens.  
   * **Good Version**: A balanced 3-column desktop layout with normalized widget heights and logical module pairings (e.g. Column 1: Workspaces; Column 2: Quick Links + Pomodoro; Column 3: Todos + Notes).

5. **Cluttered Card Header Typography & Rigid Controls**  
   * **Element**: Card titles `.title` and scope toggles `.seg` (`src/ui/widgets/widgets.module.css#L906-L913`, `L947-L970`).  
   * **Problem**: Every card screams with tracked-out, 11px uppercase labels (`letter-spacing: 0.04em; text-transform: uppercase`). Directly adjacent, the scope toggle (`Global | Product launch`) uses a heavy, bordered rectangular box that looks like an unstyled HTML table cell and competes with the card title for hierarchy.  
   * **Good Version**: Card titles should use clean sentence-case typography (`13px`, `font-weight: 600`, color `--fg`). Scope toggles should be redesigned as modern, compact pill switches with subtle background fills.

6. **Fragmented UI Paradigms Across Dashboard, Popup, and Side Panel**  
   * **Element**: `WorkspaceRow` card styling (`src/ui/components/rows.module.css#L2232-L2256`) vs list styling (`L2093-L2103`).  
   * **Problem**: In the popup, workspaces are scannable 1-line list items. In the dashboard and side panel, they morph into blocky cards with heavy top accent borders (`border-top: 3px solid var(--dot)`), which wastes horizontal and vertical density, truncates titles, and breaks visual muscle memory across surfaces.  
   * **Good Version**: Single unified workspace row component that defaults to dense horizontal list format across all three views, preserving scannability and full workspace labels.

---

## (2) Prioritized Polish Plan

### Decision Summary
* **Default Wallpaper**: Must be theme-adaptive. Light mode defaults to `mist` or soft gradient; dark mode defaults to `slate` / dark twilight gradient.
* **Card Translucency**: Yes. Cards should use frosted glass (`color-mix` with `backdrop-filter: blur(16px)` and subtle border highlights).
* **Clock & Search**: Merge into a single streamlined top navigation header.
* **Workspaces Widget**: Cap height at `380px` with internal scroll. Display single-column horizontal rows with count badge in header (`WORKSPACES (19)`).
* **Unsorted & 0-Tab Workspaces**: Unsorted in another window gets a compact badge (`Window 2 · Unsorted`); 0-tab workspaces show `0 tabs` in `--fg-subtle` with 75% opacity and no timestamp.

---

### Priority Changes (1 to 12)

#### 1. Theme-Adaptive Default Wallpaper
* **File & Element**: `src/entrypoints/dashboard/wallpaper.ts#L720-L728`, `src/entrypoints/dashboard/App.tsx#L294-L306`.
* **Exact Change**:
  Add dark wallpaper default `slate`:
  ```ts
  export const DEFAULT_WALLPAPER_DARK = { kind: "gradient", value: "slate" } as const;
  export const DEFAULT_WALLPAPER_LIGHT = { kind: "gradient", value: "mist" } as const;
  ```
  In `wallpaperBackground(wp, isDark)`: resolve default dynamically based on active theme if user hasn't explicitly customized it.
* **Why**: Eliminates jarring dark cards on pastel pink/cyan background in dark theme.
* **Risk**: Low. Presets remain intact in `WallpaperPicker`.

#### 2. Frosted Glassmorphism for Dashboard Cards
* **File & Element**: `src/ui/widgets/widgets.module.css#L879-L887`.
* **Exact Change**:
  ```css
  .card {
    background: color-mix(in srgb, var(--bg-elev) 82%, transparent);
    backdrop-filter: blur(16px) saturate(1.2);
    -webkit-backdrop-filter: blur(16px) saturate(1.2);
    border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
    border-radius: var(--radius);
    box-shadow: 0 4px 20px rgb(0 0 0 / 0.18), 0 1px 3px rgb(0 0 0 / 0.1);
  }
  ```
* **Why**: Blends cards organically into wallpaper textures while maintaining WCAG text contrast (`--fg` #e7e9ec on dark blurred surface yields > 9:1; `--fg-muted` #a3a9b4 yields > 5.2:1).
* **Risk**: Minor GPU compositing cost on low-end machines; automatically falls back to solid `--bg-elev` where unsupported.

#### 3. Unify Clock, Search, and Customize into a Top Navigation Bar
* **File & Element**: `src/entrypoints/dashboard/App.tsx#L308-L330`, `src/entrypoints/dashboard/dashboard.module.css#L376-L425`.
* **Exact Change**:
  Remove standalone `.bar` and wrap clock, search, and customize into a single `.top` bar:
  ```css
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-4);
    height: 56px;
    padding: 0 var(--sp-4);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--bg-elev) 82%, transparent);
    backdrop-filter: blur(16px);
    border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }
  ```
  Adjust Clock typography: time `28px` tabular-nums (`line-height: 1`), date/greeting inline at `12px` (`--fg-muted`). Search input fixed width `400px`, height `36px`. Customize button placed on the far right as a 32x32 icon button.
* **Why**: Recovers ~100px of vertical space, eliminates the empty void next to search, and removes the floating gear button.
* **Risk**: Low. Restructures DOM layout in `App.tsx`.

#### 4. Workspaces Widget: Cap Height with Internal Scroll & Full-Width Rows
* **File & Element**: `src/ui/widgets/WorkspacesWidget.tsx#L1433-L1457`, `src/ui/widgets/widgets.module.css#L1211-L1215`.
* **Exact Change**:
  Replace `.wsGrid` multi-column grid with a single-column list capped at `max-height: 380px`:
  ```css
  .wsList {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    max-height: 380px;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-right: var(--sp-1);
  }
  ```
  Render `WorkspaceRow` without `card` prop, providing 1-line layout: dot (10px), title (ellipsis with min 180px room), tab count (`--fs-xs`), and `...` menu.
* **Why**: Prevents 19 workspaces from expanding the card to 1000px+, restores column balance, and eliminates name truncation.
* **Risk**: Low. `useRoving` already handles scrollable lists.

#### 5. Unsorted & 0-Tab Workspace Representation
* **File & Element**: `src/ui/components/WorkspaceRow.tsx#L1954-L1984`.
* **Exact Change**:
  - For `tabCount === 0`: Render count as `0 tabs` with color `--fg-subtle`, dim row opacity to `0.75`, suppress `savedAt` timestamp.
  - For Unsorted in another window: Render badge `.tag`:
    ```css
    .tag {
      padding: 1px 6px;
      border-radius: 10px;
      font-size: 10px;
      background: var(--bg-hover);
      color: var(--fg-muted);
      border: 1px solid var(--border);
    }
    ```
    Text: `Window 2 · Unsorted` (shortened, avoiding menu collision).
  - Add total count badge to Card Header: `title={`${t("workspaces")} (${list.length})`}`.
* **Why**: Instantly distinguishes empty/dormant workspaces from active tab sets across windows.
* **Risk**: Low.

#### 6. Structured 3-Column Dashboard Grid
* **File & Element**: `src/entrypoints/dashboard/dashboard.module.css#L432-L441`.
* **Exact Change**:
  ```css
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--sp-5);
    align-items: start;
  }
  @media (max-width: 960px) {
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (max-width: 640px) {
    .grid { grid-template-columns: 1fr; }
  }
  ```
* **Why**: Replaces dynamic auto-fill staircasing with a disciplined 3-column layout that evenly spans the 1100px max-width page.
* **Risk**: Low.

#### 7. Modern Sentence-Case Card Header Typography
* **File & Element**: `src/ui/widgets/widgets.module.css#L894-L913`.
* **Exact Change**:
  ```css
  .head {
    min-height: 40px;
    padding: var(--sp-2) var(--sp-4);
    border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  }
  .title {
    font-size: var(--fs); /* 13px */
    font-weight: 600;
    letter-spacing: normal;
    text-transform: none; /* sentence case */
    color: var(--fg);
  }
  ```
* **Why**: Eliminates aggressive all-caps uppercase styling; aligns with native modern OS design systems.
* **Risk**: Low. Purely aesthetic CSS update.

#### 8. Redesign ScopeSwitch as a Floating Segmented Pill
* **File & Element**: `src/ui/widgets/widgets.module.css#L947-L971`.
* **Exact Change**:
  ```css
  .seg {
    display: inline-flex;
    padding: 2px;
    border-radius: 20px;
    background: var(--bg-sunken);
    border: 1px solid var(--border);
  }
  .seg button {
    padding: 2px 10px;
    border-radius: 16px;
    font-size: var(--fs-xs);
    color: var(--fg-muted);
    border: 0;
  }
  .seg button[aria-pressed="true"] {
    background: var(--bg-elev);
    color: var(--fg);
    font-weight: 600;
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.15);
  }
  ```
* **Why**: Replaces rigid rectangular box with an ergonomic segmented control; removes harsh blue background (`--accent-soft`).
* **Risk**: Low. Text contrast is > 8:1 for active and > 4.5:1 for inactive.

#### 9. Quick Links Squircle Tile Polish
* **File & Element**: `src/ui/widgets/widgets.module.css#L1142-L1180`.
* **Exact Change**:
  ```css
  .tiles {
    grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
    gap: var(--sp-3);
  }
  .tile {
    height: 80px;
    border-radius: var(--radius);
    transition: background var(--dur), transform var(--dur);
  }
  .tile:hover {
    background: color-mix(in srgb, var(--bg-hover) 80%, transparent);
    transform: translateY(-1px);
  }
  .tileIcon {
    width: 40px;
    height: 40px;
    border-radius: var(--radius); /* squircle */
    background: var(--bg-sunken);
    border: 1px solid var(--border);
  }
  ```
* **Why**: 40px rounded squircles align with modern Chrome and macOS icon design better than 36px circular badges.
* **Risk**: Low.

#### 10. Omnibar Search Styling & Dropdown Anchor
* **File & Element**: `src/ui/widgets/widgets.module.css#L1112-L1134`, `src/ui/components/controls.module.css#L2393-L2403`.
* **Exact Change**:
  Style search input with `height: 36px`, border `1px solid var(--border-input)`, background `var(--bg-sunken)`, and `:focus-within` border `var(--focus)` with `box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 25%, transparent)`. Dropdown menu gets `backdrop-filter: blur(20px)` and `border: 1px solid var(--border)`.
* **Why**: Provides clear affordance and visual weight to search as the primary action on the page.
* **Risk**: Low.

#### 11. Dark Mode Token Contrast Elevation
* **File & Element**: `src/ui/theme.css#L66-L103`.
* **Exact Change**:
  Update dark tokens:
  ```css
  --border: #32363e;        /* was #2b2e35; improves card boundary separation from 1.3:1 to 1.9:1 */
  --border-strong: #474d58; /* was #3c414b */
  --bg-elev: #1e2026;       /* was #212329; richer neutral charcoal */
  --bg-hover: #2a2e37;      /* was #262931 */
  ```
* **Why**: Card borders currently fade into deep backgrounds; crisp boundaries prevent muddy card outlines.
* **Risk**: Low. All text tokens remain >= 5:1 contrast against these adjusted surfaces.

#### 12. Pomodoro and Notes Rhythm Standardization
* **File & Element**: `src/ui/widgets/widgets.module.css#L1019-L1038`, `L1083-L1092`.
* **Exact Change**:
  - In Pomodoro: Reduce `.timer` font size from `40px` light to `34px` tabular-nums (`font-weight: 400`), aligning baseline rhythm with adjacent cards.
  - In Notes: Set `.textarea` background to `color-mix(in srgb, var(--bg) 60%, transparent)` with `border: 1px solid var(--border)`.
* **Why**: Eliminates erratic typography scales between widgets in the bottom row.
* **Risk**: Low.

---

## (3) Popup and Side Panel Polish

### Popup (360x540)
1. **Header Density & Vertical Space Recovery**  
   * **Element**: `src/ui/sections/Header.tsx#L2470-L2525`, `src/ui/sections/sections.module.css#L2652-L2658`.  
   * **Change**: Reduce `.header` min-height from `44px` to `38px` and padding from `var(--sp-2)` to `4px 8px`. Set active workspace button font to `13px` semibold.  
   * **Why**: In a 540px fixed-height popup, header + search currently consumes ~92px (17% of total screen). Tightening frees up space for 1.5 additional tab rows without scrolling.  
   * **Risk**: None; touch targets on desktop Chrome extensions are mouse-first.

2. **Tab Group Bracket & Margin Alignment**  
   * **Element**: `src/ui/components/rows.module.css#L2258-L2291` (`.group`, `.groupHead`, `.inGroup`).  
   * **Change**: Replace `box-shadow: inset 2px 0 0 var(--dot)` with an explicit `border-left: 2px solid var(--dot); margin-left: 14px; padding-left: 6px;`. Align group chevron and name directly above tab favicons.  
   * **Why**: The inset box-shadow currently hugs the tab favicon too tightly, creating an uncomfortable visual tangle.  
   * **Risk**: None.

3. **Footer Action Bar Cleanup & "Close 0 dupes" Disabling**  
   * **Element**: `src/entrypoints/popup/popup.module.css#L2568-L2585`.  
   * **Change**: When duplicate count is 0, render button as disabled (`opacity: 0.4; pointer-events: none;`). Standardize footer buttons to `height: 24px; font-size: 11px;`.  
   * **Why**: A clickable "Close 0 dupes" button triggers zero actions and confuses users.  
   * **Risk**: None.

4. **Section Header Typography & Badge Standardization**  
   * **Element**: `src/ui/sections/sections.module.css` (`WORKSPACES`, `TABS IN THIS WINDOW`, `SAVED LINKS`).  
   * **Change**: Standardize headers to `11px`, `font-weight: 600`, `--fg-muted`, with counts displayed in soft pill badges: `TABS · 6`. Set inline action buttons (`+ New`, `+ Add`) to `20px` height.  
   * **Why**: Creates clean, uniform rhythm between sections.  
   * **Risk**: None.

---

### Side Panel (400px Wide, Full Height)
1. **Eliminate 2-Column Workspaces Card Grid; Use Clean List Rows**  
   * **Element**: `src/entrypoints/sidepanel/`, `src/ui/components/rows.module.css#L2232-L2256` (`.cards`, `.card`).  
   * **Change**: Remove `.cards` grid mode in side panel. Render workspaces as single-line horizontal rows (`.row`) with dot, name, tab count, and action menu.  
   * **Why**: At 400px width, 2-column cards leave only ~175px per workspace. Titles like `"Espresso research"` wrap or truncate awkwardly, and the heavy top accent border (`border-top: 3px solid var(--dot)`) visually clashes with the tab list below.  
   * **Risk**: Low; eliminates duplicate layout code.

2. **Tab Domain Subtitle Legibility**  
   * **Element**: `src/ui/components/rows.module.css#L2104-L2106`, `L2171-L2178` (`.two`, `.sub`).  
   * **Change**: For 2-line tab rows (`height: 40px`), adjust secondary domain text (`docs.example.com`): set font to `11px`, color to `--fg-muted: #a3a9b4` (contrast 5.8:1 on dark, up from `--fg-subtle`), with `1px` top margin.  
   * **Why**: The domain is currently faint and hard to scan in dark theme.  
   * **Risk**: None.

3. **Streamline Bulk Tab Actions**  
   * **Element**: `src/ui/sections/sections.module.css#L2646-L2651` (`.toolbar`, `.windowActions`).  
   * **Change**: In sidepanel, move `Suspend others` and `Close 0 dupes` from their standalone row into the existing section menu button (`...` next to `TABS IN THIS WINDOW`), or render them as an ultra-compact icon-text subbar (`height: 24px`).  
   * **Why**: The dedicated button strip currently breaks the vertical scanning continuity of the tab list.  
   * **Risk**: None.

4. **Refine Accordion Sections in Sidepanel Footer**  
   * **Element**: Bottom widget links (`> TODOS`, `> NOTES`, `> POMODORO`) in `src/entrypoints/sidepanel/`.  
   * **Change**: Style accordions with `border-top: 1px solid var(--border)`, `height: 36px`, chevron toggle icon on left, and pending count pill on right (`Todos · 2`).  
   * **Why**: Currently look like raw, unfinished unstyled text lines.  
   * **Risk**: None.

---

## (4) Toolbar Icon Feedback (`icons.png` & Geometry)

### 1. Variant Evaluation Across Toolbars
* **B1 (Graphite `#3c4149`)**: Fails on Chrome Dark Toolbar (`#35363a`). The body contrast is ~1.15:1 (near-zero delta), causing the icon frame to vanish and leaving floating white interior cutouts.
* **B2 (Slate `#5f6672`)**: Marginally visible on dark toolbar (~1.6:1), but looks faded, muddy, and low-contrast on light toolbar (`#f1f3f4`).
* **B3 (Charcoal `#2b2e35`)**: Complete failure on dark toolbar (`#2b2e35` is darker than `#35363a`, creating an inverted black hole).
* **B4 (Light Grey `#e3e5e9`)**: Fails on Chrome Light Toolbar (`#f1f3f4`). The body has 1.12:1 contrast against light grey and vanishes.
* **B0 (Blue `#2f6fde`) & B5 (Graphite with Blue Accent Tab `#4d8dff`)**:
  * **Best Monochrome Solution**: **B5 with adaptive styling** or **B0 (Reference)**.
  * **Verdict**: No single static grey silhouette can maintain adequate contrast (>= 3:1) on both `#f1f3f4` (Chrome light toolbar) and `#35363a` (Chrome dark toolbar).
  * **Recommendation**: Implement dynamic icons via `chrome.action.setIcon`:
    - On light toolbar / system light: use **B1 (Graphite)**.
    - On dark toolbar / system dark: use **B4 (Light Grey body with dark glyph)**.
    - If restricted to a single asset: use an **accent color (B0 Blue)** or an icon with an outline/stroke keyline.

### 2. SVG Geometry Polish (viewBox `0 0 128`)
* **Current Spec**: Body `x16 y16 w96 h96 rx18`; tabs `y28 h12 rx4, x28/53/78 w22`; page `x28 y46 w72 h54 rx8`.
* **Flaws**:
  1. *Tab Gaps*: Tabs sit at x=28, x=53, x=78 with width 22. Gap is `53 - (28 + 22) = 3px`. At 16px toolbar size, `3 * (16 / 128) = 0.375px`. The gaps completely fill in, rendering as a blurry solid block.
  2. *Gap to Page*: Tab bottom is `y=40`; page top is `y=46`. Gap is `6px` (`0.75px` at 16px size). It blurs into anti-aliasing mush.
  3. *Optical Balance*: Page is `72x54` (`y=46` to `y=100`). The visual weight is heavily bottom-biased; tabs feel squished against the top margin.
  4. *Concentric Corner Radii*: Outer body `rx18` with inner padding 12px requires inner radius `rx6` for concentricity. Page `rx8` is slightly too round; tab `rx4` turns a 12px tab into a pill rather than an architectural tab folder.
* **Proposed Concrete Numeric Master (viewBox `0 0 128`)**:
  * Body: `x="14" y="14" width="100" height="100" rx="20"` (increases edge presence).
  * Tabs: `y="26" height="16" rx="3"`; `w="22"`; `x1="26"`, `x2="53"`, `x3="80"` (gap increased to `5px` = clean integer fraction).
  * Page: `x="26" y="48" width="76" height="54" rx="6"`.
  * Vertical Gap (Tabs to Page): `48 - (26 + 16) = 6px` with cleaner optical separation.

### 3. Dedicated 16px Icon Master
A 128px SVG scaled down to 16px will not render 3 distinct tabs. A dedicated `icon-16.png` / 16px SVG master is essential:
* Simplify the glyph to pixel-snapped dimensions:
  * Outer frame: `16x16` (or `14x14` centered with 1px border).
  * Tab strip: 1 active tab (`w=6px, h=3px`) flanked by 1px shoulder steps.
  * Page cutout: `12x8px` solid block.
  * Integer stroke widths only (no sub-pixel fractional coordinates).

### 4. Grey Icon vs Brand Discoverability
* **Chrome Toolbar**: A monochrome grey icon gets completely lost among vibrant third-party extension icons (1Password, Bitwarden, Google Translate). Adding an active state accent (e.g. B5 with a vivid blue `#2560c8` selected tab or active green status dot) dramatically improves glanceability without looking garish.
* **Chrome Web Store Listing (128px)**: A grey icon looks inactive, disabled, or like a utility placeholder. The Store icon must use Tabitat's signature brand blue (`#1a73e8` / `#2560c8`) with full contrast and dimension.

---

## (5) Visual Bugs vs Design Choices

1. **Side Panel Workspace Card Top Border Corner Bleed**  
   * In `ui-review-sidepanel-dark.png`, workspace cards have `border-top: 3px solid var(--dot)` on a container with `border-radius: var(--radius)`. CSS renders the top border with square rectangular ends that poke out past the rounded corner radius, creating an unclipped jagged artifact at the top-left and top-right corners.
2. **Dashboard Search Skeleton Layout Shift (CLS Bug)**  
   * In `src/entrypoints/dashboard/dashboard.module.css#L426-L430`, `.searchSkeleton` is hardcoded to `height: 40px`. However, the mounted `SearchBox` container has a height of `28px` / `32px` (`controls.module.css#L2393`). When the lazy-loaded search chunk mounts, the top row visibly jumps by 8–12px.
3. **Double Ellipsis Collision on Truncated Workspace Cards**  
   * In `ui-review-dashboard-dark.png`, workspace `"Product ..."` truncates with CSS `text-overflow: ellipsis`, placing three dots directly next to the `...` (`IconMore`) action button: `Product ...  ...`. This looks like a text formatting bug.
4. **Three-Way Redundant Workspace Title in Popup**  
   * In `ui-review-popup-dark.png`, the active workspace `"Product launch"` is displayed:
     1. In the top Header dropdown trigger (`Header.tsx`),
     2. In the `WORKSPACES (3)` list row immediately below it,
     3. In the `TABS IN THIS WINDOW (6)` section header directly below that.  
     Displaying the identical title three times in a 200px vertical span is redundant and wastes critical popup real estate.
5. **Over-Prominent "Clear done" Button in Dark Theme Todos**  
   * In `ui-review-dashboard-dark.png`, the `Clear done` button in the Todos card uses `.ghost` with color `--accent` (`#7aa7ff`). Because `--accent` is high-contrast light blue on dark theme, the secondary "Clear done" action visually overpowers the uncompleted todo items themselves. It should use `--fg-muted`.
6. **Clock Card Lacks Card Header Chrome**  
   * In `src/ui/widgets/Clock.tsx`, `Clock` is wrapped in `.card .clock` but omits the `.head` container present on every other widget card (`QUICK LINKS`, `WORKSPACES`, `TODOS`). Consequently, its internal padding (`var(--sp-4) var(--sp-5)`) and top alignment are completely misaligned with the adjacent search bar and cards below it.
