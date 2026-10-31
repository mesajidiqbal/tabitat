// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, type MenuItem } from "./Menu";

afterEach(cleanup);

const open = (items: MenuItem[]) => {
  render(<Menu label="Actions" trigger="..." items={items} />);
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
};
const key = (k: string) => fireEvent.keyDown(document.activeElement as Element, { key: k });

describe("Menu", () => {
  it("caps the popover to the viewport height and scrolls", () => {
    const css = readFileSync("src/ui/components/Menu.module.css", "utf8");
    const rule = /\.menu \{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).toContain("max-height: calc(100vh - 8px)");
    expect(rule).toContain("overflow-y: auto");
  });

  it("keeps disabled items focusable but inert", () => {
    const onA = vi.fn();
    const onB = vi.fn();
    open([
      { label: "A", onSelect: onA },
      { label: "B", onSelect: onB, disabled: true },
    ]);
    key("ArrowDown");
    const b = screen.getByRole("menuitem", { name: "B" });
    expect(document.activeElement).toBe(b);
    fireEvent.click(b);
    expect(onB).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("opens a second level, selects from it, and Back / Escape return", () => {
    const pick = vi.fn();
    open([
      { label: "Top", onSelect: () => undefined },
      {
        label: "Move to workspace…",
        submenuLabel: "Move to workspace",
        onSelect: () => undefined,
        submenu: () => [{ label: "Work", onSelect: pick }],
      },
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to workspace…" }));
    expect(screen.getByRole("menu", { name: "Move to workspace" })).toBeTruthy();
    const items = screen.getAllByRole("menuitem").map((e) => e.textContent);
    expect(items).toEqual(["Back", "Work"]);
    expect(document.activeElement?.textContent).toBe("Back");
    key("Escape");
    expect(screen.getByRole("menu", { name: "Actions" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to workspace…" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Back" }));
    expect(screen.getByRole("menu", { name: "Actions" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to workspace…" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Work" }));
    expect(pick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("wraps radio items in a labelled group, apart from action items", () => {
    render(
      <Menu
        label="Actions"
        trigger="..."
        radioLabel="Workspaces"
        items={[
          { label: "One", checked: true, onSelect: () => undefined },
          { label: "Two", checked: false, onSelect: () => undefined },
          { label: "New", separatorBefore: true, onSelect: () => undefined },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const group = screen.getByRole("group", { name: "Workspaces" });
    expect(group.querySelectorAll('[role="menuitemradio"]').length).toBe(2);
    expect(group.contains(screen.getByRole("menuitem", { name: "New" }))).toBe(false);
  });
});
