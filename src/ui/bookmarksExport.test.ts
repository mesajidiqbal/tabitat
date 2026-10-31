import { describe, expect, it } from "vitest";
import type { SavedLink, SavedTab } from "@/core/model/types";
import { pickOtherBookmarks, uniqueFolderName, workspaceBookmarkEntries } from "./bookmarksExport";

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
  it("prefers id 2, else the second child", () => {
    expect(pickOtherBookmarks(root(n("1"), n("2"), n("3")))?.id).toBe("2");
    expect(pickOtherBookmarks(root(n("a"), n("b")))?.id).toBe("b");
    expect(pickOtherBookmarks([])).toBeUndefined();
  });
});
