// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it } from "vitest";
import type { Collected } from "./bookmarks-tree";
import { ImportDestination } from "./ImportDestination";
import { ImportFooter, type ImportFooterProps } from "./ImportFooter";

afterEach(cleanup);

const empty: Collected = { entries: [], links: 0, folders: 0, unsupported: 0, capped: 0 };
const footer = (o: Partial<ImportFooterProps> = {}) =>
  render(
    <ImportFooter
      collected={empty}
      preview={{ added: 0, skipped: 0, counts: {} }}
      shortened={0}
      canImport={false}
      busy={false}
      granted={false}
      onImport={() => undefined}
      onRemovePermission={() => undefined}
      {...o}
    />,
  );

describe("ImportFooter", () => {
  it("shows Remove permission whenever granted, not only after an import", () => {
    footer({ granted: true });
    expect(screen.getByRole("button", { name: "Remove bookmarks permission" })).toBeTruthy();
  });

  it("hides Remove permission when not granted", () => {
    footer({ granted: false });
    expect(screen.queryByRole("button", { name: "Remove bookmarks permission" })).toBeNull();
  });

  it("hints to select something while the selection is empty, not while busy", () => {
    const { unmount } = footer();
    expect(screen.getByText("Select folders or bookmarks above to import")).toBeTruthy();
    unmount();
    footer({ busy: true });
    expect(screen.queryByText("Select folders or bookmarks above to import")).toBeNull();
  });
});

describe("ImportDestination as", () => {
  const dest = (d: "quicklinks" | "workspace") =>
    render(
      <ImportDestination
        dest={d}
        onDest={() => undefined}
        name="W"
        onName={() => undefined}
        color="blue"
        onColor={() => undefined}
        as="tabs"
        onAs={() => undefined}
      />,
    );

  it("offers tabs (checked) / links for workspace destinations", () => {
    dest("workspace");
    const tabs = screen.getByLabelText(
      /Open as tabs when the workspace is opened/,
    ) as HTMLInputElement;
    expect(tabs.checked).toBe(true);
    expect(screen.getByLabelText(/Keep as saved links/)).toBeTruthy();
  });

  it("is hidden for quick links", () => {
    dest("quicklinks");
    expect(screen.queryByLabelText(/Keep as saved links/)).toBeNull();
  });
});
