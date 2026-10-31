/**
 * Section registry: ids are the URL hashes (`options.html#suspension`). Each section is loaded on
 * demand (`lazy`), so the page ships only the section being shown; the shell wraps them in a
 * Suspense boundary.
 */
import type { ComponentType } from "preact";
import { lazy } from "preact/compat";
import type { MsgKey } from "@/i18n";

export interface SectionDef {
  id: string;
  label: MsgKey;
  Component: ComponentType;
}

export const SECTIONS: readonly SectionDef[] = [
  {
    id: "general",
    label: "optGeneral",
    Component: lazy(() => import("./GeneralSection").then((m) => m.GeneralSection)),
  },
  {
    id: "suspension",
    label: "optSuspension",
    Component: lazy(() => import("./SuspensionSection").then((m) => m.SuspensionSection)),
  },
  {
    id: "sessions",
    label: "optSessions",
    Component: lazy(() => import("./SessionsSection").then((m) => m.SessionsSection)),
  },
  {
    id: "pomodoro",
    label: "optPomodoro",
    Component: lazy(() => import("./PomodoroSection").then((m) => m.PomodoroSection)),
  },
  {
    id: "sync",
    label: "optSync",
    Component: lazy(() => import("./SyncSection").then((m) => m.SyncSection)),
  },
  {
    id: "shortcuts",
    label: "optShortcuts",
    Component: lazy(() => import("./ShortcutsSection").then((m) => m.ShortcutsSection)),
  },
  {
    id: "data",
    label: "optData",
    Component: lazy(() => import("./DataSection").then((m) => m.DataSection)),
  },
  {
    id: "about",
    label: "optAbout",
    Component: lazy(() => import("./AboutSection").then((m) => m.AboutSection)),
  },
];

/** Old hashes that now live inside another section (`#bookmarks`: Data › Import bookmarks). */
const HASH_ALIASES: Readonly<Record<string, string>> = { bookmarks: "data" };

/** The section named by a location hash ("#suspension"); unknown or empty falls back to General. */
export function sectionFromHash(hash: string): SectionDef {
  const raw = hash.replace(/^#/, "");
  const id = Object.hasOwn(HASH_ALIASES, raw) ? (HASH_ALIASES[raw] as string) : raw;
  return SECTIONS.find((s) => s.id === id) ?? (SECTIONS[0] as SectionDef);
}
