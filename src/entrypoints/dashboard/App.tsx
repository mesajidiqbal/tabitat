/**
 * Dashboard (docs/PHASE4.md §4; also the new-tab page of the newtab flavor): one top bar (clock,
 * search, ⚙ Customize), the backup reminder banner, widget cards in settings.dashboard.widgets
 * order. Widgets are code-split (lazy + Suspense with per-widget skeletons of the cards'
 * min-heights); the wallpaper image is loaded after first paint and reloaded whenever the
 * setting's value (its `#<ts>` stamp) changes. The default `auto` wallpaper follows the effective
 * theme; over any other wallpaper the top bar sits on a scrim so its text keeps its contrast.
 */
import { effect } from "@preact/signals";
import type { ComponentType } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import type { WidgetId } from "@/core/model/types";
import { t } from "@/i18n";
import { ErrorBanner } from "@/ui/components/ErrorBanner";
import { ProgressRow } from "@/ui/components/ProgressRow";
import { Toast } from "@/ui/components/Toast";
import { IconSettings } from "@/ui/icons";
import { BackupBanner } from "@/ui/sections/BackupBanner";
import { store, useStore } from "@/ui/store";
import { applyTheme } from "@/ui/theme";
import { Skeleton } from "@/ui/widgets/Card";
import { Clock } from "@/ui/widgets/Clock";
import { gridWidgets } from "@/ui/widgets/order";
import s from "./dashboard.module.css";
import { dashboard, dashSettings } from "./settings";
import {
  effectiveDark,
  isAutoWallpaper,
  isImageValue,
  shouldDropImageBlob,
  type Wallpaper,
  wallpaperBackground,
} from "./wallpaper";

type W = ComponentType<{ compact?: boolean; docTitle?: boolean }>;

const SearchWidget = lazy(() => import("@/ui/widgets").then((m) => ({ default: m.SearchWidget })));
const Customize = lazy(() => import("./Customize").then((m) => ({ default: m.Customize })));
const CARDS: Record<Exclude<WidgetId, "clock" | "search">, W> = {
  quicklinks: lazy(() => import("@/ui/widgets").then((m) => ({ default: m.QuickLinksGrid }))),
  workspaces: lazy(() => import("@/ui/widgets").then((m) => ({ default: m.WorkspacesWidget }))),
  todos: lazy(() => import("@/ui/widgets").then((m) => ({ default: m.Todos }))),
  notes: lazy(() => import("@/ui/widgets").then((m) => ({ default: m.Notes }))),
  pomodoro: lazy(() => import("@/ui/widgets").then((m) => ({ default: m.Pomodoro }))),
};

effect(() => applyTheme(dashSettings.value.theme));

/**
 * The uploaded wallpaper (data: URL) for an image setting `value`, loaded after first paint. A new
 * value (another upload, here or on another page) loads again; a load that finishes after a
 * newer one started is dropped, so an older picture never replaces a newer one.
 */
function useWallpaperImage(value: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    if (value === null) return setUrl(null);
    const id = setTimeout(
      () =>
        void import("./wallpaper-db")
          .then((m) => m.loadImageUrl(value))
          .then(
            (u) => mine === seq.current && setUrl(u),
            () => mine === seq.current && setUrl(null),
          ),
      0,
    );
    return () => clearTimeout(id);
  }, [value]);
  return url;
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** The system colour-scheme preference, live (for the `auto` wallpaper under theme "system"). */
function usePrefersDark(): boolean {
  const [dark, setDark] = useState(() => globalThis.matchMedia?.(DARK_QUERY).matches ?? false);
  useEffect(() => {
    const mq = globalThis.matchMedia?.(DARK_QUERY);
    if (!mq) return;
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark;
}

/** Deletes the stored image once the wallpaper is no longer one (here, elsewhere or synced). */
function useOrphanCleanup(ready: boolean, wp: Wallpaper): void {
  const drop = shouldDropImageBlob(ready, wp);
  useEffect(() => {
    if (!drop) return;
    const id = setTimeout(
      () => void import("./wallpaper-db").then((m) => m.deleteImage()).catch(() => undefined),
      1000,
    );
    return () => clearTimeout(id);
  }, [drop, wp.kind]);
}

export function App() {
  useStore();
  const dash = dashboard.value;
  const [customize, setCustomize] = useState(false);
  const gear = useRef<HTMLButtonElement>(null);
  const wp = dash.wallpaper;
  const image = useWallpaperImage(wp.kind === "image" && isImageValue(wp.value) ? wp.value : null);
  useOrphanCleanup(store.ready.value, wp);
  const dark = effectiveDark(dashSettings.value.theme, usePrefersDark());
  /** Any wallpaper but the theme-matched one can be anything behind the text: a scrim. */
  const scrim = isAutoWallpaper(wp) ? "" : s.scrim;
  const background = image
    ? `center / cover no-repeat url("${image}")`
    : wallpaperBackground(wp, dark);
  const has = (w: WidgetId) => dash.widgets.includes(w);
  const close = () => {
    setCustomize(false);
    gear.current?.focus();
  };
  // Hidden clock / search leave no empty grid track (dashboard.module.css).
  const layout = has("clock")
    ? has("search")
      ? ""
      : s.noSearch
    : has("search")
      ? s.noClock
      : s.gearOnly;
  return (
    <div class={s.page} style={{ background }}>
      <div class={s.app}>
        <header class={`${s.top} ${layout} ${scrim}`}>
          <h1 class="sr-only">{t("appName")}</h1>
          {has("clock") && <Clock />}
          {has("search") && (
            <div class={s.searchSlot}>
              <Suspense fallback={<div class={s.searchSkeleton} />}>
                <SearchWidget />
              </Suspense>
            </div>
          )}
          <button
            ref={gear}
            type="button"
            class={s.gear}
            aria-label={t("dashCustomize")}
            title={t("dashCustomize")}
            aria-expanded={customize}
            onClick={() => (customize ? close() : setCustomize(true))}
          >
            <IconSettings />
          </button>
        </header>
        <BackupBanner variant="page" />
        <ErrorBanner />
        <ProgressRow />
        <main class={s.grid}>
          {gridWidgets(dash.widgets).map((id) => {
            const Card = CARDS[id as keyof typeof CARDS];
            return (
              <Suspense key={id} fallback={<Skeleton widget={id} />}>
                <Card docTitle />
              </Suspense>
            );
          })}
          {gridWidgets(dash.widgets).length === 0 && <p class={s.empty}>{t("dashNoWidgets")}</p>}
        </main>
      </div>
      {customize && (
        <Suspense fallback={null}>
          <Customize onClose={close} />
        </Suspense>
      )}
      <Toast />
    </div>
  );
}
