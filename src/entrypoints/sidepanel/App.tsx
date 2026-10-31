/**
 * Side panel: same read model and sections as the popup (workspaces as rows), full height,
 * sticky headers; plus collapsible Todos / Notes / Pomodoro sections (Phase 4). The dashboard is
 * one click away in the header; the recovery banner sits below the scroll area.
 */
import { ErrorBanner } from "@/ui/components/ErrorBanner";
import { ProgressRow } from "@/ui/components/ProgressRow";
import { SearchBox } from "@/ui/components/SearchBox";
import { Toast } from "@/ui/components/Toast";
import { useSurface } from "@/ui/hooks/useSurface";
import { ClosedSection } from "@/ui/sections/ClosedSection";
import { Header } from "@/ui/sections/Header";
import { LinksSection } from "@/ui/sections/LinksSection";
import { RecoveryBanner } from "@/ui/sections/RecoveryBanner";
import { RESULTS_ID, resultId, SearchResults } from "@/ui/sections/SearchResults";
import { TabsSection } from "@/ui/sections/TabsSection";
import { WorkspacesSection } from "@/ui/sections/WorkspacesSection";
import { useStore } from "@/ui/store";
import { PanelWidgets } from "./PanelWidgets";
import s from "./sidepanel.module.css";

export function App() {
  useStore();
  const ui = useSurface("panel");
  const searching = ui.query.trim() !== "";
  return (
    <div class={s.app}>
      <div class={s.top}>
        <Header variant="panel" />
        <SearchBox
          value={ui.query}
          onInput={ui.setQuery}
          onKeyDown={ui.onSearchKeyDown}
          inputRef={ui.inputRef}
          listId={RESULTS_ID}
          activeId={ui.hits.length > 0 ? resultId(ui.selected) : undefined}
        />
        <ErrorBanner />
        <ProgressRow />
      </div>
      <main class={s.main}>
        {searching ? (
          <SearchResults hits={ui.hits} selected={ui.selected} onSelect={ui.setSelected} />
        ) : (
          <>
            <WorkspacesSection variant="panel" onExitTop={ui.focusSearch} />
            <TabsSection variant="panel" />
            <LinksSection variant="panel" />
            <ClosedSection variant="panel" />
            <PanelWidgets />
          </>
        )}
      </main>
      <RecoveryBanner />
      <Toast />
    </div>
  );
}
