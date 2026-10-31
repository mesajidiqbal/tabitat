/**
 * Background-owned storage keys the UI reads (src/background/keys.ts BgKeys; not imported: it
 * pulls in valibot). A module of its own so lazily loaded sections (Options) can read one without
 * pulling in the shared read model (store.ts).
 */
export const RECOVERY_KEY = "recovery:pending";
export const IMPORT_FAILED_KEY = "import:failed";
export const RECOVERY_HINT_KEY = "recovery:hint";
/** `BgKeys.sidePanelOpen` (storage.session): window ids with an open side panel. */
export const SIDEPANEL_OPEN_KEY = "sidepanel:open";
