/** Widget frame: a titled card on the dashboard, a bare block (controls only) when compact. */
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { Scope } from "@/core/model/types";
import { t } from "@/i18n";
import c from "../components/controls.module.css";
import { activeMeta } from "../store";
import s from "./widgets.module.css";

export interface WidgetProps {
  /** Side panel variant: no card chrome or title (the section header has it). */
  compact?: boolean;
}

/** Id of a card's title (focusable by script: where focus goes when the card's list empties). */
export const cardTitleId = (id: string) => `w-${id}-h`;

export function Card(p: {
  id: string;
  title: string;
  compact?: boolean | undefined;
  actions?: ComponentChildren;
  children?: ComponentChildren;
}) {
  const hid = cardTitleId(p.id);
  return (
    <section
      class={p.compact ? s.compact : s.card}
      aria-labelledby={p.compact ? undefined : hid}
      aria-label={p.compact ? p.title : undefined}
      data-widget={p.id}
    >
      {(!p.compact || p.actions) && (
        <div class={s.head}>
          {p.compact ? (
            <span class={s.title} />
          ) : (
            <h2 class={s.title} id={hid} tabIndex={-1}>
              {p.title}
            </h2>
          )}
          {p.actions}
        </div>
      )}
      <div class={s.body}>{p.children}</div>
    </section>
  );
}

/**
 * Placeholder while a widget chunk or its record loads (no layout shift): `widget` gives a
 * dashboard card's skeleton that card's min-height (widgets.module.css); `small` is the in-card one.
 */
export function Skeleton({ small, widget }: { small?: boolean; widget?: string }) {
  return (
    <div class={small ? s.skeletonSm : s.skeleton} data-skeleton={widget} aria-hidden="true" />
  );
}

export type ScopeMode = "global" | "workspace";

/** Global vs the window's active workspace; falls back to global when there is none. */
export function useScope() {
  const [mode, setMode] = useState<ScopeMode>("global");
  const meta = activeMeta.value;
  const scope: Scope = mode === "workspace" && meta ? meta.id : "global";
  const wsName = meta ? (meta.kind === "unsorted" ? t("unsorted") : meta.name) : null;
  return { mode: meta ? mode : "global", setMode, scope, wsName };
}

export function ScopeSwitch(p: {
  mode: ScopeMode;
  setMode: (m: ScopeMode) => void;
  wsName: string | null;
  label: string;
}) {
  if (p.wsName === null) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a two-button toggle group, not a form fieldset
    <div class={s.seg} role="group" aria-label={p.label}>
      <button type="button" aria-pressed={p.mode === "global"} onClick={() => p.setMode("global")}>
        {t("dashScopeGlobal")}
      </button>
      <button
        type="button"
        aria-pressed={p.mode === "workspace"}
        title={p.wsName}
        onClick={() => p.setMode("workspace")}
      >
        {p.wsName}
      </button>
    </div>
  );
}

/** Inline "not saved" row of a widget (useSyncedRecord error): Retry or Discard the edits. */
export function SaveError(p: { text: string | null; onRetry: () => void; onDiscard: () => void }) {
  if (p.text === null) return null;
  return (
    <div class={s.notice} role="alert" data-testid="save-error">
      <span>{p.text}</span>
      <button type="button" class={c.btn} onClick={p.onRetry}>
        {t("retry")}
      </button>
      <button type="button" class={c.btn} onClick={p.onDiscard}>
        {t("dashDiscard")}
      </button>
    </div>
  );
}
