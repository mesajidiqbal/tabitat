# Tabitat — progress & resume checkpoint

This file is the single place to look when resuming work after a pause.
Update it at the end of every phase (and at any forced pause).

## Current checkpoint

- Phase: **5 done** (tag `phase-5`), version `1.0.0`, **manual QA run on
  Chrome 157**; the QA fixes (side panel toggle, shortcut
  fallback, Option+B, import in Options › Data, drag-to-move, header
  workspace menu, empty-by-default workspaces, bookmarks import as tabs,
  save-as-bookmarks folder, permission sync, gear icon) were reviewed by
  Codex and Gemini (`docs/reviews/qa-round-*.md`, triage in
  `docs/reviews/qa-round-triage.md`) and the accepted items fixed.
- Repository: `https://github.com/mesajidiqbal/tabitat` (public); `main` +
  `phase-*` tags were pushed once, at the pre-QA commit. **Everything after
  that is local** and was rebased, so the next push needs
  `git push --force-with-lease origin main` (the customer decides when).
- Numbers: 959 unit tests, 56 Playwright e2e on Chrome 157, budgets green
  (popup 36.9 KB gz JS).
- UI polish pass after a Codex + Gemini design review (`docs/reviews/
  ui-review-*.md`, triage in `ui-review-triage.md`): theme-matched default
  wallpaper, one dashboard top bar, 3/2/1 grid with a capped workspaces card,
  sentence-case headers, side panel workspace rows; new slate toolbar icon.
- QA record: `docs/MANUAL-QA.md` results table: Q1–Q9, Q11–Q14, Q16, Q17
  pass; Q10 skipped (no Edge); Q15 (Brave) skipped by the tester for now;
  e2e row filled.
- **Customer actions before v1.0.0**: decide the app icon (candidates were
  shown; `scripts/gen-icons.mjs` + `npm run assets` regenerate everything);
  optionally run Q15 on Brave from `~/Downloads/tabitat-1.0.0-chrome.zip`;
  push (force-with-lease) and tag `v1.0.0` (release workflow builds the
  zips); Web Store listing from `store/README.md` (data usage: Web history,
  handled locally).
- Known gaps carried (post-1.0 candidates): e2e not run in CI (installed
  Chrome); pointer clicks on todo / quick-link tile buttons do not update the
  roving tab stop; actions-cell arrow keys are a simplification of the APG
  widget mode; `_execute_action` not in the tour; a worker restart between
  `forgetTab` and the tab's close during a move loses the forgotten state
  (narrow); Edge/Vivaldi/Opera/Arc untested.

## Review process (every phase)

1. Finish phase deliverables; tests + lint + build green.
2. Codex review: `codex exec --sandbox read-only -m <frontier> "<prompt>"`
   → `docs/reviews/phaseN-codex.md`.
3. Gemini review: `agy -p "<prompt>" --sandbox --model gemini-3.8-flash-high`
   → `docs/reviews/phaseN-gemini.md`.
4. Triage findings into `docs/reviews/phaseN-triage.md` (accept / reject
   with reason), apply accepted fixes, re-run tests.
5. Commit, tag `phase-N`, update this file, check usage limits before
   starting the next phase.

## Phase log

| Phase | Status | Tag | Notes |
|---|---|---|---|
| 0 | done | `phase-0` | design reviewed by Codex + Gemini; scaffold green |
| 1a | done | — | spike S1–S14 on Chrome + Brave (`docs/SPIKE.md`) |
| 1 | done | `phase-1` | core + engine; 2 review rounds; 476 tests |
| 2 | done | `phase-2` | popup/side panel/recovery; 2 reviews, 2 fix passes; 522 tests, 8 e2e |
| 3 | done | `phase-3` | suspension, duplicates, options, sync, bookmarks; 2 reviews, 2 fix passes; 684 tests, 16 e2e |
| 4 | done | `phase-4` | dashboard/newtab, HTML export, reminder, perf gate; 2 reviews, 2 fix passes; 842 tests, 29 e2e |
| 5 | done | `phase-5` | onboarding, a11y, i18n, assets, docs, release; Gemini + Codex reviewed, 1 fix pass each; 887 tests, 56 e2e |
