/**
 * Small popover menu (role=menu) for row "…" actions and the header switcher. Fixed-positioned
 * under its trigger (flips up near the bottom), arrows move, Esc closes and refocuses.
 */
import { type ComponentChildren, Fragment, type Ref } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "@/i18n";
import s from "./Menu.module.css";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  icon?: ComponentChildren;
  danger?: boolean;
  disabled?: boolean;
  hint?: ComponentChildren;
  /** Makes the item a menuitemradio with this checked state. */
  checked?: boolean;
  /** Draws a separator above the item. */
  separatorBefore?: boolean;
  /**
   * Makes the item open a second level: selecting it replaces the list with these items (a
   * "Back" item first), the menu stays open and focus moves to the first item. Escape or Back
   * returns to the first level. `onSelect` is not called.
   */
  submenu?: () => MenuItem[];
  /** Accessible name of the second level (default: the item's label). */
  submenuLabel?: string;
  /** Run `onSelect` without closing the menu. */
  keepOpen?: boolean;
}

export interface MenuProps {
  label: string;
  items: MenuItem[];
  /** Rendered under the items (e.g. colour swatches); gets `close`. */
  extra?: (close: () => void) => ComponentChildren;
  trigger: ComponentChildren;
  triggerClass?: string;
  triggerRef?: Ref<HTMLButtonElement>;
  tabIndex?: number;
  disabled?: boolean;
  /** Which trigger edge the popover lines up with (default `end`, right-aligned). */
  align?: "start" | "end";
  /** Class of the wrapper around trigger + popover (default: inline-flex). */
  wrapClass?: string;
  /** Accessible name of the `role="group"` that wraps the radio (checked) items. */
  radioLabel?: string;
  /** Where focus goes when the menu closes (default: the trigger). */
  returnFocus?: () => void;
}

// Disabled items stay in the arrow order so their hint is announced; they just do nothing.
const ITEMS = '[role^="menuitem"]';

/** Splits items into runs: consecutive radio items form one group, the rest stay flat. */
function segments(items: MenuItem[]) {
  const out: Array<{ radio: boolean; start: number; items: MenuItem[] }> = [];
  items.forEach((it, i) => {
    const radio = it.checked !== undefined;
    const last = out[out.length - 1];
    if (last && last.radio === radio && !it.separatorBefore) last.items.push(it);
    else out.push({ radio, start: i, items: [it] });
  });
  return out;
}

export function Menu(p: MenuProps) {
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number } | null>(null);
  const btn = useRef<HTMLButtonElement | null>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [sub, setSub] = useState<{ label: string; items: MenuItem[] } | null>(null);
  const close = (refocus = true) => {
    setPos(null);
    setSub(null);
    if (refocus) (p.returnFocus ?? (() => btn.current?.focus()))();
  };
  const toggle = () => {
    if (pos) return close();
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    if (p.align === "start") setPos({ top: r.bottom + 4, left: Math.max(0, r.left) });
    else setPos({ top: r.bottom + 4, right: Math.max(4, window.innerWidth - r.right) });
  };
  useLayoutEffect(() => {
    const el = pop.current;
    if (!pos || !el) return;
    const r = el.getBoundingClientRect();
    const b = btn.current?.getBoundingClientRect();
    if (b && r.bottom > window.innerHeight - 4)
      el.style.top = `${Math.max(4, b.top - r.height - 4)}px`;
    // Keep the popover inside the viewport horizontally.
    const max = Math.max(0, window.innerWidth - r.width - 4);
    const left = Math.min(Math.max(0, r.left), max);
    if (left !== r.left) {
      el.style.right = "auto";
      el.style.left = `${left}px`;
    }
    el.querySelector<HTMLElement>(ITEMS)?.focus();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!el.contains(t) && !btn.current?.contains(t)) close(false);
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [pos !== null]);
  // Second level opened or left: focus its first item.
  const firstRun = useRef(true);
  useLayoutEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    pop.current?.querySelector<HTMLElement>(ITEMS)?.focus();
  }, [sub]);
  const back: MenuItem = { label: t("menuBack"), onSelect: () => setSub(null), keepOpen: true };
  const shown = sub ? [back, ...sub.items] : p.items;
  const renderItem = (it: MenuItem, i: number) => {
    const onClick = () => {
      if (it.disabled) return;
      if (it.submenu) return setSub({ label: it.submenuLabel ?? it.label, items: it.submenu() });
      if (it.keepOpen) return it.onSelect();
      close();
      it.onSelect();
    };
    const cls = `${s.item} ${it.danger ? s.dangerItem : ""}`;
    const disabled = it.disabled ? ("true" as const) : undefined;
    const body = (
      <>
        {it.icon}
        <span>{it.label}</span>
        {it.hint}
      </>
    );
    return (
      <Fragment key={`${i}:${it.label}`}>
        {it.separatorBefore && <div class={s.sep} />}
        {it.checked === undefined ? (
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-disabled={disabled}
            class={cls}
            onClick={onClick}
          >
            {body}
          </button>
        ) : (
          <button
            type="button"
            role="menuitemradio"
            aria-checked={it.checked}
            tabIndex={-1}
            aria-disabled={disabled}
            class={cls}
            onClick={onClick}
          >
            {body}
          </button>
        )}
      </Fragment>
    );
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const list = [...(pop.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") list[(i + 1) % list.length]?.focus();
    else if (e.key === "ArrowUp") list[(i - 1 + list.length) % list.length]?.focus();
    else if (e.key === "Home") list[0]?.focus();
    else if (e.key === "End") list[list.length - 1]?.focus();
    else if (e.key === "Escape") sub ? setSub(null) : close();
    else if (e.key === "Tab") close(false);
    else return;
    if (e.key !== "Tab") e.preventDefault();
    e.stopPropagation();
  };
  const setBtn = (el: HTMLButtonElement | null) => {
    btn.current = el;
    const r = p.triggerRef;
    if (typeof r === "function") r(el);
    else if (r) r.current = el;
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: stops row activation; keys handled by the menu
    <span
      class={p.wrapClass ?? s.wrap}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.stopPropagation()}
    >
      <button
        ref={setBtn}
        type="button"
        class={p.triggerClass ?? s.trigger}
        aria-label={p.label}
        title={p.label}
        aria-haspopup="menu"
        aria-expanded={pos !== null}
        tabIndex={p.tabIndex}
        disabled={p.disabled}
        onClick={toggle}
      >
        {p.trigger}
      </button>
      {pos && (
        <div
          ref={pop}
          role="menu"
          aria-label={sub ? sub.label : p.label}
          class={s.menu}
          style={{
            top: `${pos.top}px`,
            ...(pos.left !== undefined ? { left: `${pos.left}px` } : { right: `${pos.right}px` }),
          }}
          onKeyDown={onKeyDown}
        >
          {segments(shown).map((seg) =>
            seg.radio ? (
              // biome-ignore lint/a11y/useSemanticElements: a fieldset inside role=menu is not valid
              <div key={seg.start} role="group" aria-label={p.radioLabel}>
                {seg.items.map((it, j) => renderItem(it, seg.start + j))}
              </div>
            ) : (
              seg.items.map((it, j) => renderItem(it, seg.start + j))
            ),
          )}
          {p.extra && !sub && <div class={s.sep} />}
          {!sub && p.extra?.(() => close())}
        </div>
      )}
    </span>
  );
}
