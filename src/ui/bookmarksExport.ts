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

/** "Other bookmarks": id "2" on Chrome, else the second (then first) child of the tree root. */
export function pickOtherBookmarks(roots: readonly Node[]): Node | undefined {
  const kids = roots[0]?.children ?? [];
  return kids.find((k) => k.id === "2") ?? kids[1] ?? kids[0];
}

/** Must run synchronously in a click handler (needs the user gesture). */
const requestPermission = (): Promise<boolean> =>
  chrome.permissions.request({ permissions: ["bookmarks"] });

export type SaveResult =
  | { kind: "denied" }
  | { kind: "saved"; bookmarks: number; folders: string[] };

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
export async function saveWorkspacesAsBookmarks(
  ids: readonly string[] | "named",
  pending?: Promise<boolean>,
): Promise<SaveResult> {
  // `pending`: a request the caller already made synchronously in its click handler.
  const granted = await (pending ?? requestPermission());
  if (!granted) return { kind: "denied" };
  const items = await readWorkspaces(ids);
  const base = chrome.runtime.getURL("/suspended.html");
  const bm = chrome.bookmarks;
  const other = pickOtherBookmarks(await bm.getTree());
  if (!other) throw new Error("No bookmarks root folder found");
  const kids = await bm.getChildren(other.id);
  const root =
    kids.find((k) => k.url === undefined && k.title === ROOT_FOLDER) ??
    (await bm.create({ parentId: other.id, title: ROOT_FOLDER }));
  const taken = new Set((await bm.getChildren(root.id)).map((k) => k.title));
  let bookmarks = 0;
  const folders: string[] = [];
  for (const { meta, tabs } of items) {
    const title = uniqueFolderName(meta.name, taken);
    taken.add(title);
    const folder = await bm.create({ parentId: root.id, title });
    for (const e of workspaceBookmarkEntries(tabs, meta.resources ?? [], base)) {
      await bm.create({ parentId: folder.id, title: e.title, url: e.url });
      bookmarks++;
    }
    folders.push(title);
  }
  return { kind: "saved", bookmarks, folders };
}

/** Localized sentence for a result (toast or line text). */
export function saveResultText(r: SaveResult): string {
  if (r.kind === "denied") return t("bmExportDenied");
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
