# ADR-004: the dashboard is the new-tab page

Status: accepted, revised 2026-10-31 (originally 2026-10-30: the override shipped as a separate
build flavor).

Decision: a single build. The manifest always sets `chrome_url_overrides.newtab` to
`dashboard.html`; there is one store listing, "Tabitat", and one zip.

Why: Chrome prompts users about new-tab page changes, and users can restore Chrome's page from
that prompt. The dashboard is still reachable from the popup and the side panel, and is
bookmarkable (`chrome-extension://<id>/dashboard.html`).

Consequences: one listing and one zip to maintain; CI builds once.
