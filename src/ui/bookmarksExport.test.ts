import { afterEach, describe, expect, it, vi } from "vitest";
import type { SavedLink, SavedTab } from "@/core/model/types";
import {
  pickOtherBookmarks,
  saveResultText,
  saveWorkspacesAsBookmarks,
  uniqueFolderName,
  workspaceBookmarkEntries,
} from "./bookmarksExport";

const BASE = "chrome-extension://abc/suspended.html";
const tab = (index: number, url: string, title: string): SavedTab => ({
  id: `t${index}`,
  url,
  title,
  index,
});
const link = (order: number, url: string, title: string): SavedLink => ({
  id: `l${order}`,
  url,
  title,
  order,
  addedAt: 0,
});

describe("workspaceBookmarkEntries", () => {
  it("lists tabs by index, then links by order", () => {
    const out = workspaceBookmarkEntries(
      [tab(1, "https://b.test/", "B"), tab(0, "https://a.test/", "A")],
      [link(1, "https://l2.test/", "L2"), link(0, "https://l1.test/", "L1")],
      BASE,
    );
    expect(out.map((e) => e.title)).toEqual(["A", "B", "L1", "L2"]);
  });

  it("skips unrestorable URLs and unwraps placeholders", () => {
    const wrapped = `${BASE}#u=${encodeURIComponent("https://real.test/x")}`;
    const out = workspaceBookmarkEntries(
      [
        tab(0, "javascript:alert(1)", "bad"),
        tab(1, wrapped, "Real"),
        tab(2, "data:text/html,x", "d"),
      ],
      [link(0, "edge://settings", "e")],
      BASE,
    );
    expect(out).toEqual([{ url: "https://real.test/x", title: "Real" }]);
  });

  it("uses the URL for an empty title", () => {
    expect(workspaceBookmarkEntries([tab(0, "https://a.test/", "  ")], [], BASE)).toEqual([
      { url: "https://a.test/", title: "https://a.test/" },
    ]);
  });
});

describe("uniqueFolderName", () => {
  it("keeps a free name and suffixes a taken one", () => {
    expect(uniqueFolderName("Work", ["Home"])).toBe("Work");
    expect(uniqueFolderName("Work", ["Work"])).toBe("Work (2)");
    expect(uniqueFolderName("Work", ["Work", "Work (2)"])).toBe("Work (3)");
  });
});

describe("pickOtherBookmarks", () => {
  const n = (id: string) => ({ id, title: id }) as chrome.bookmarks.BookmarkTreeNode;
  const root = (...kids: chrome.bookmarks.BookmarkTreeNode[]) =>
    [{ id: "0", title: "", children: kids }] as chrome.bookmarks.BookmarkTreeNode[];
  it("prefers id 2, else a child titled Other bookmarks, never by position", () => {
    expect(pickOtherBookmarks(root(n("1"), n("2"), n("3")))?.id).toBe("2");
    const titled = { id: "q", title: "Other Bookmarks" } as chrome.bookmarks.BookmarkTreeNode;
    expect(pickOtherBookmarks(root(n("a"), titled))?.id).toBe("q");
    expect(pickOtherBookmarks(root(n("a"), n("b")))).toBeUndefined();
    expect(pickOtherBookmarks([])).toBeUndefined();
  });
});

describe("pickOtherBookmarks folderType", () => {
  it("prefers the child typed other over id 2 and order", () => {
    const kid = (id: string, folderType?: string) =>
      ({ id, title: id, folderType }) as chrome.bookmarks.BookmarkTreeNode;
    const tree = [
      { id: "0", title: "", children: [kid("x", "bookmarks-bar"), kid("2"), kid("y", "other")] },
    ] as chrome.bookmarks.BookmarkTreeNode[];
    expect(pickOtherBookmarks(tree)?.id).toBe("y");
  });
});

describe("saveWorkspacesAsBookmarks", () => {
  afterEach(() => vi.unstubAllGlobals());

  const removed: string[] = [];
  const stub = (
    create: (b: { title: string; url?: string }) => Promise<{ id: string }>,
    workspaces = 1,
  ) => {
    removed.length = 0;
    const ids = Array.from({ length: workspaces }, (_, i) => `w${i}`);
    const store: Record<string, unknown> = { "ws:index": ids };
    for (const id of ids) {
      store[`ws:meta:${id}`] = { id, name: `Alpha${id}`, kind: "named", resources: [] };
      store[`ws:tabs:${id}`] = {
        tabs: Array.from({ length: 3 }, (_, i) => ({
          id: `t${i}`,
          url: `https://a${i}.test/`,
          title: `A${i}`,
          index: i,
        })),
      };
    }
    vi.stubGlobal("chrome", {
      runtime: { getURL: (p: string) => `chrome-extension://x${p}` },
      storage: { local: { get: async () => store } },
      permissions: { request: async () => true },
      bookmarks: {
        getTree: async () => [{ id: "0", title: "", children: [{ id: "1" }, { id: "2" }] }],
        getChildren: async () => [{ id: "9", title: "Tabitat" }],
        create,
        removeTree: async (id: string) => void removed.push(id),
      },
    });
  };

  it("a second call waits for the running export", async () => {
    const order: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let n = 0;
    stub(async (b) => {
      order.push(`create:${b.title}`);
      if (n++ === 0) await gate;
      return { id: String(n) };
    });
    const first = saveWorkspacesAsBookmarks("named");
    const second = saveWorkspacesAsBookmarks("named");
    await vi.waitFor(() => expect(order.length).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(order.length).toBe(1);
    release();
    await Promise.all([first, second]);
    expect(order.length).toBe(2 * 4);
  });

  it("removes the folder it created and reports nothing saved when a create fails", async () => {
    let n = 0;
    stub(async () => {
      n++;
      if (n === 4) throw new Error("boom");
      return { id: `n${n}` };
    });
    const r = await saveWorkspacesAsBookmarks("named");
    expect(removed).toEqual(["n1"]);
    expect(r.kind).toBe("failed");
    expect(saveResultText(r)).toMatch(/^Nothing was saved to Tabitat\/Alphaw0: /);
  });

  it("in a bulk export removes only the failed workspace folder", async () => {
    let n = 0;
    stub(async () => {
      n++;
      if (n === 6) throw new Error("boom"); // second workspace, its second bookmark
      return { id: `n${n}` };
    }, 3);
    const r = await saveWorkspacesAsBookmarks("named");
    expect(removed).toEqual(["n5"]);
    expect(r).toEqual({ kind: "partial", saved: 1, total: 3 });
    expect(saveResultText(r)).toBe("Saved 1 of 3 workspaces to Tabitat");
  });

  it("throws a clear error when Other bookmarks cannot be found", async () => {
    stub(async () => ({ id: "x" }));
    (chrome.bookmarks as { getTree: unknown }).getTree = async () => [
      { id: "0", title: "", children: [{ id: "1", title: "Bar" }] },
    ];
    await expect(saveWorkspacesAsBookmarks("named")).rejects.toThrow(
      "Could not find the Other bookmarks folder",
    );
  });
});
