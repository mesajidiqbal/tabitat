/**
 * Header: active workspace (dot + name) with a ▾ menu taking the free width, then
 * surface-specific icon buttons. The popup has no search button: its search box sits right below
 * and `/` focuses it (C3.P1).
 */

import type { WorkspaceMeta } from "@/core/model/types";
import { t } from "@/i18n";
import { newWorkspaceOpen, openExtPage, switchTo, toggleSidePanel } from "../actions";
import { IconButton } from "../components/IconButton";
import { Menu, type MenuItem } from "../components/Menu";
import { focusList } from "../hooks/useRoving";
import { IconChevronDown, IconGrid, IconSettings, IconSidePanel } from "../icons";
import { activeMeta, activeWorkspaceId, owners, sidePanelOpenHere, store } from "../store";
import { colorVar } from "../theme";
import s from "./sections.module.css";
import { WS_LIST_ID } from "./WorkspacesSection";

const MAX_LISTED = 15;

/** Every workspace for the menu: named ones in index order, then Unsorted ones. */
function switchItems(): MenuItem[] {
  const metas = store.metas.value;
  const all = store.index.value.map((id) => metas[id]).filter((m): m is WorkspaceMeta => !!m);
  const ordered = [
    ...all.filter((m) => m.kind === "named"),
    ...all.filter((m) => m.kind !== "named"),
  ];
  const active = activeWorkspaceId.value;
  const own = owners.value;
  const w = store.windowId.value;
  const items: MenuItem[] = ordered.slice(0, MAX_LISTED).map((m) => {
    const elsewhere = own[m.id] !== undefined && own[m.id] !== w;
    return {
      label: m.kind === "unsorted" ? t("unsorted") : m.name,
      checked: m.id === active,
      icon: <span aria-hidden="true">{m.id === active ? "✓" : ""}</span>,
      disabled: elsewhere,
      hint: elsewhere ? <small>{t("openElsewhere")}</small> : undefined,
      onSelect: () => void switchTo(m.id),
    };
  });
  if (ordered.length > MAX_LISTED) {
    items.push({ label: t("allWorkspaces"), onSelect: () => focusList(WS_LIST_ID) });
  }
  return items;
}

export function Header(p: { variant: "popup" | "panel" }) {
  const meta = activeMeta.value;
  const name = !meta ? t("noWorkspace") : meta.kind === "unsorted" ? t("unsorted") : meta.name;
  const popup = p.variant === "popup";
  return (
    <header class={s.header}>
      <h1 class="sr-only">{t("appName")}</h1>
      <Menu
        label={t("currentWorkspaceMenu", name)}
        trigger={
          <>
            <span class={s.headerDot} style={{ "--dot": colorVar(meta?.color) }} />
            <span class={s.headerName} data-testid="active-workspace">
              {name}
            </span>
            <IconChevronDown size={12} />
          </>
        }
        align="start"
        wrapClass={s.headerMenu}
        radioLabel={t("workspaces")}
        items={[
          ...switchItems(),
          {
            label: t("newWorkspace"),
            separatorBefore: true,
            onSelect: () => (newWorkspaceOpen.value = true),
          },
          { label: t("openDashboard"), onSelect: () => openExtPage("/dashboard.html") },
          { label: t("recoveryAndBackup"), onSelect: () => openExtPage("/recovery.html") },
        ]}
      />
      {popup ? (
        <IconButton
          label={sidePanelOpenHere.value ? t("closeSidePanel") : t("openSidePanel")}
          icon={<IconSidePanel />}
          keyshortcuts="s"
          onClick={toggleSidePanel}
        />
      ) : (
        <IconButton
          label={t("openDashboard")}
          icon={<IconGrid />}
          onClick={() => openExtPage("/dashboard.html")}
        />
      )}
      <IconButton
        label={t("openSettings")}
        icon={<IconSettings />}
        onClick={() => void chrome.runtime.openOptionsPage()}
      />
    </header>
  );
}
