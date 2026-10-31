// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmButton } from "./ConfirmButton";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => {
  const onConfirm = vi.fn();
  render(<ConfirmButton label="Purge" confirm="Confirm purge" onConfirm={onConfirm} />);
  return onConfirm;
};

describe("ConfirmButton", () => {
  it("arms on the first click, announces it, and confirms on the second", () => {
    const onConfirm = setup();
    fireEvent.click(screen.getByRole("button", { name: "Purge" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.querySelector("[aria-live]")?.textContent).toBe("Click again to confirm");
    fireEvent.click(screen.getByRole("button", { name: "Confirm purge" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Purge" })).toBeTruthy();
  });

  it("does not disarm on a timer", () => {
    vi.useFakeTimers();
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Purge" }));
    vi.advanceTimersByTime(60_000);
    expect(screen.getByRole("button", { name: "Confirm purge" })).toBeTruthy();
  });

  it("disarms on Cancel, Escape and blur", () => {
    const onConfirm = setup();
    const arm = () => fireEvent.click(screen.getByRole("button", { name: "Purge" }));
    arm();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Confirm purge" })).toBeNull();
    arm();
    fireEvent.keyDown(screen.getByRole("button", { name: "Confirm purge" }), { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Confirm purge" })).toBeNull();
    arm();
    fireEvent.focusOut(screen.getByRole("button", { name: "Confirm purge" }), {
      relatedTarget: document.body,
    });
    expect(screen.queryByRole("button", { name: "Confirm purge" })).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
