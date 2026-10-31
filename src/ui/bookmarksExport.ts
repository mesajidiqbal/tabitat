/**
 * "Save as bookmarks folder": copies a workspace's saved tabs and links into the browser's
 * bookmarks (Other bookmarks > Tabitat > <workspace name>). Runs in the page with the optional
 * `bookmarks` permission, like the import; it never merges into or deletes existing folders.
 * The pure part (entry list, folder naming) is separate so it can be tested without chrome.*.
 */

import { Keys, type SavedLink, type SavedTab, type WorkspaceMeta } from "@/core/model/types";
import { classifyUrl, unwrapUrl } from "@/core/ops/url";
import { t } from "@/i18n";
import { errorText } from "./actions";
import { showToast } from "./components/Toast";

export const ROOT_FOLDER = "Tabitat";

export interface BookmarkEntry {
  url: string;
  title: string;
}

/**
 * Bookmarks of a workspace: its tabs by index, then its saved links by order. Placeholder URLs
 * are unwrapped; URLs the browser could not restore (`classifyUrl` "skip") are left out.
 */
export function workspaceBookmarkEntries(
  tabs: readonly SavedTab[],
  links: readonly SavedLink[],
  placeholderBase: string,
): BookmarkEntry[] {
  const out: BookmarkEntry[] = [];
  const add = (rawUrl: string, title: string) => {
    const url = unwrapUrl(rawUrl, placeholderBase);
    if (classifyUrl(url) === "skip") return;
    out.push({ url, title: title.trim() === "" ? url : title });
  };
  for (const tab of [...tabs].sort((a, b) => a.index - b.index)) add(tab.url, tab.title);
  for (const l of [...links].sort((a, b) => a.order - b.order)) add(l.url, l.title);
  return out;
}

/** `name`, or `name (2)`, `name (3)`, … when `taken` already holds it (case-sensitive). */
export function uniqueFolderName(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(name)) return name;
  for (let n = 2; ; n++) {
    const candidate = `${name} (${n})`;
    if (!used.has(candidate)) return candidate;
  }
}

type Node = chrome.bookmarks.BookmarkTreeNode;

/**
 * "Other bookmarks": the child typed `other` (`folderType`, Chrome 134+), else id "2", else a
 * child titled like "Other bookmarks". Never guesses by position (the first child is the
 * Bookmarks bar on Chrome).
 */
export function pickOtherBookmarks(roots: readonly Node[]): Node | undefined {
  const kids = roots[0]?.children ?? [];
  const typed = (k: Node) => (k as Node & { folderType?: string }).folderType === "other";
  return (
    kids.find(typed) ??
    kids.find((k) => k.id === "2") ??
    kids.find((k) => /other bookmarks/i.test(k.title))
  );
}

/** Must run synchronously in a click handler (needs the user gesture). */
const requestPermission = (): Promise<boolean> =>
  chrome.permissions.request({ permissions: ["bookmarks"] });

export type SaveResult =
  | { kind: "denied" }
  | { kind: "saved"; bookmarks: number; folders: string[] }
  /** A create failed; the workspace folder it left behind was removed. `error` is its text. */
  | { kind: "failed"; folder: string; error: string }
  /** Bulk export: `saved` of `total` workspaces were saved before one failed (and was removed). */
  | { kind: "partial"; saved: number; total: number };

// One export at a time per page: a second click waits for the running one.
let queue: Promise<unknown> = Promise.resolve();

async function readWorkspaces(ids: readonly string[] | "named") {
  const store = chrome.storage.local;
  let list: string[];
  if (ids === "named") {
    const idx = (await store.get(Keys.wsIndex))[Keys.wsIndex];
    list = Array.isArray(idx) ? idx.filter((x): x is string => typeof x === "string") : [];
  } else list = [...ids];
  const keys = list.flatMap((id) => [Keys.wsMeta(id), Keys.wsTabs(id)]);
  const got = keys.length ? await store.get(keys) : {};
  const out: Array<{ meta: WorkspaceMeta; tabs: SavedTab[] }> = [];
  for (const id of list) {
    const meta = got[Keys.wsMeta(id)] as WorkspaceMeta | undefined;
    if (!meta || (ids === "named" && meta.kind !== "named")) continue;
    const tabs = (got[Keys.wsTabs(id)] as { tabs?: SavedTab[] } | undefined)?.tabs ?? [];
    out.push({ meta, tabs });
  }
  return out;
}

/**
 * Saves the workspaces (`"named"` = every named one) as sub-folders of Other bookmarks > Tabitat.
 * Call it synchronously from the click handler: the permission request is the first thing it
 * does, before any await. Throws on browser errors.
 */
export function saveWorkspacesAsBookmarks(
  ids: readonly string[] | "named",
  pending?: Promise<boolean>,
): Promise<SaveResult> {
  // `pending`: a request the caller already made synchronously in its click handler.
  const granted = pending ?? requestPermission();
  const run = queue.then(async () => {
    if (!(await granted)) return { kind: "denied" } as const;
    return doSave(ids);
  });
  queue = run.catch(() => undefined);
  return run;
}

async function doSave(ids: readonly string[] | "named"): Promise<SaveResult> {
  const items = await readWorkspaces(ids);
  const base = chrome.runtime.getURL("/suspended.html");
  const bm = chrome.bookmarks;
  const other = pickOtherBookmarks(await bm.getTree());
  if (!other) throw new Error(t("bmNoOther"));
  const plans = items.map(({ meta, tabs }) => ({
    name: meta.name,
    entries: workspaceBookmarkEntries(tabs, meta.resources ?? [], base),
  }));
  const kids = await bm.getChildren(other.id);
  const root =
    kids.find((k) => k.url === undefined && k.title === ROOT_FOLDER) ??
    (await bm.create({ parentId: other.id, title: ROOT_FOLDER }));
  const taken = new Set((await bm.getChildren(root.id)).map((k) => k.title));
  let bookmarks = 0;
  const folders: string[] = [];
  for (const { name, entries } of plans) {
    const title = uniqueFolderName(name, taken);
    taken.add(title);
    let folderId: string | undefined;
    let added = 0;
    try {
      folderId = (await bm.create({ parentId: root.id, title })).id;
      for (const e of entries) {
        await bm.create({ parentId: folderId, title: e.title, url: e.url });
        added++;
      }
    } catch (e) {
      // Remove only the folder created in this run, never the Tabitat root or older folders.
      if (folderId !== undefined) await bm.removeTree(folderId).catch(() => undefined);
      return folders.length === 0
        ? { kind: "failed", folder: title, error: errorText(e) }
        : { kind: "partial", saved: folders.length, total: plans.length };
    }
    bookmarks += added;
    folders.push(title);
  }
  return { kind: "saved", bookmarks, folders };
}

/** Localized sentence for a result (toast or line text). */
export function saveResultText(r: SaveResult): string {
  if (r.kind === "denied") return t("bmExportDenied");
  if (r.kind === "failed") return t("bmNothingSaved", [`${ROOT_FOLDER}/${r.folder}`, r.error]);
  if (r.kind === "partial") return t("bmSavedPartialAll", [r.saved, r.total]);
  const [only] = r.folders;
  const one = r.bookmarks === 1;
  return r.folders.length === 1 && only !== undefined
    ? t(one ? "bmSavedOne" : "bmSavedMany", [r.bookmarks, `${ROOT_FOLDER}/${only}`])
    : t(one ? "bmSavedAllOne" : "bmSavedAllMany", [r.bookmarks, r.folders.length]);
}

/** Row menu action: one workspace, with a toast for the outcome. */
export async function saveWorkspaceAsBookmarks(
  workspaceId: string,
  pending?: Promise<boolean>,
): Promise<void> {
  try {
    showToast({
      message: saveResultText(await saveWorkspacesAsBookmarks([workspaceId], pending)),
    });
  } catch (e) {
    showToast({ message: errorText(e) });
  }
}
