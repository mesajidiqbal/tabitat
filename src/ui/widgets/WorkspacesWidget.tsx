/**
 * Workspaces widget: cards (colour, name, status, tab
 * count) in a body that scrolls past 320 px. Workspaces open in another window (named ones and
 * other windows' Unsorted) form a second grid, "Other windows", after the rest; each grid has its
 * own roving tab stop and two-dimensional arrows. Click switches the window this page lives in
 * (`workspace.switch`; a workspace that window already shows is just kept, one open in another
 * window is focused there). Middle-click or the card menu opens it in a new window
 * (`workspace.open`). "New" opens the inline form.
 */

import { useState } from "preact/hooks";
import type { WorkspaceMeta } from "@/core/model/types";
import { t } from "@/i18n";
import { send } from "@/messaging/client";
import { attempt } from "../actions";
import c from "../components/controls.module.css";
import { EmptyState } from "../components/EmptyState";
import { WorkspaceForm } from "../components/WorkspaceForm";
import { WorkspaceRow } from "../components/WorkspaceRow";
import { focusFirst, gridColumns, type RovingItem, useRoving } from "../hooks/useRoving";
import { IconPlus } from "../icons";
import { activeWorkspaceId, busy, liveTabCount, owners, store, workspaces } from "../store";
import { Card, cardTitleId, type WidgetProps } from "./Card";
import s from "./widgets.module.css";

export const DASH_WS_LIST_ID = "dash-ws-list";
export const DASH_WS_OTHER_ID = "dash-ws-other";
const OTHER_HEAD_ID = "dash-ws-other-h";

/** Keeps the focused card visible inside the scrolling body (focus alone may centre it). */
const keepInView = (e: FocusEvent) =>
  (e.target as HTMLElement).closest('[role="row"]')?.scrollIntoView?.({ block: "nearest" });

/** Middle-click on a card of `metas` (rendered in that order): open it in a new window. */
const onAux = (metas: WorkspaceMeta[]) => (e: MouseEvent) => {
  if (e.button !== 1 || busy.peek()) return;
  const opt = (e.target as HTMLElement).closest('[role="row"]');
  const all = [...(e.currentTarget as HTMLElement).querySelectorAll('[role="row"]')];
  const meta = opt ? metas[all.indexOf(opt)] : undefined;
  if (!meta) return;
  e.preventDefault();
  void attempt(() => send("workspace.open", { workspaceId: meta.id }));
};

export function WorkspacesWidget({ compact }: WidgetProps) {
  const list = workspaces.value;
  const active = activeWorkspaceId.value;
  const own = owners.value;
  const w = store.windowId.value;
  const tabs = store.wsTabs.value;
  const liveCount = liveTabCount.value;
  const [adding, setAdding] = useState(false);
  const elsewhere = (id: string) => own[id] !== undefined && own[id] !== w;
  const main = list.filter((m) => m.id === active || !elsewhere(m.id));
  const other = list.filter((m) => m.id !== active && elsewhere(m.id));
  const roving = useRoving(main.length, {
    onEmpty: () => focusFirst(cardTitleId("workspaces")),
    // Cards wrap into columns: arrows move in two dimensions.
    columns: () => gridColumns(document.getElementById(DASH_WS_LIST_ID)),
  });
  const otherRoving = useRoving(other.length, {
    onEmpty: () => focusFirst(cardTitleId("workspaces")),
    columns: () => gridColumns(document.getElementById(DASH_WS_OTHER_ID)),
  });

  const cards = (metas: WorkspaceMeta[], item: (i: number) => RovingItem) => {
    // Move up / down steps within the card's own group, so the card visibly moves.
    const peers = metas.map((m) => m.id);
    return metas.map((m, i) => (
      <WorkspaceRow
        key={m.id}
        meta={m}
        peers={peers}
        item={item(i)}
        rowIndex={i + 1}
        active={m.id === active}
        elsewhere={elsewhere(m.id)}
        tabCount={m.id === active ? liveCount : (tabs[m.id]?.tabs.length ?? 0)}
        savedAt={tabs[m.id]?.updatedAt}
        disabled={busy.value}
        card
      />
    ));
  };

  const add = !adding && (
    <button
      type="button"
      class={`${c.btn} ${c.ghost}`}
      aria-label={t("newWorkspace")}
      onClick={() => setAdding(true)}
    >
      <IconPlus size={14} />
      {t("new")}
    </button>
  );
  // The heading keeps starting with "Workspaces"; the count follows it.
  const title = list.length > 0 ? t("dashWorkspacesTitle", list.length) : t("workspaces");
  return (
    <Card id="workspaces" title={title} compact={compact} actions={add}>
      {adding && <WorkspaceForm onClose={() => setAdding(false)} />}
      {list.length === 0 ? (
        store.ready.value && (
          <EmptyState title={t("noWorkspacesTitle")} hint={t("noWorkspacesHint")} />
        )
      ) : (
        <div class={s.wsScroll} onFocusIn={keepInView}>
          {main.length > 0 && (
            // biome-ignore lint/a11y/useSemanticElements: ARIA grid of div cards (no table elements)
            <div
              id={DASH_WS_LIST_ID}
              role="grid"
              aria-label={t("workspaces")}
              aria-rowcount={main.length}
              class={s.wsGrid}
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              onAuxClick={onAux(main)}
            >
              {cards(main, roving.item)}
            </div>
          )}
          {other.length > 0 && (
            <>
              <h3 id={OTHER_HEAD_ID} class={s.wsGroupHead}>
                {t("dashOtherWindows")}
              </h3>
              {/* biome-ignore lint/a11y/useSemanticElements: ARIA grid of div cards (no table elements) */}
              <div
                id={DASH_WS_OTHER_ID}
                role="grid"
                aria-labelledby={OTHER_HEAD_ID}
                aria-rowcount={other.length}
                class={s.wsGrid}
                onMouseDown={(e) => e.button === 1 && e.preventDefault()}
                onAuxClick={onAux(other)}
              >
                {cards(other, otherRoving.item)}
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
