import { lazy, Suspense } from "preact/compat";
import { useEffect, useState } from "preact/hooks";
import { Keys } from "@/core/model/types";
import { plural, t } from "@/i18n";
import { send } from "@/messaging/client";
import { saveResultText, saveWorkspacesAsBookmarks } from "../bookmarksExport";
import c from "../components/controls.module.css";
import { exportHtmlBackup, exportJsonBackup, useStripQuery } from "../exportActions";
import { absTime } from "../format";
import { useStorageKey } from "../hooks/useStorageKey";
import { BackupBanner } from "../sections/BackupBanner";
import { ImportBackup } from "../sections/ImportBackup";
import { ConfirmAction, type Line, LineView } from "./actions";
import { errorLine } from "./errors";
import { Group, NumberField, Section } from "./fields";
import s from "./options.module.css";
import { useSettingsApi } from "./SettingsContext";
import { formatBytes, RANGES, resetPatch } from "./settings";

// Its own chunk, loaded with Data (hash `#bookmarks` is an alias for this section).
const BookmarksSection = lazy(() =>
  import("./BookmarksSection").then((m) => ({ default: m.BookmarksSection })),
);

/** Local date and time of the last backup, or null when there was none. */
const lastBackupText = (raw: unknown): string | null => {
  const at = (raw as { lastBackupAt?: unknown } | undefined)?.lastBackupAt;
  return typeof at === "number" && Number.isFinite(at) ? absTime(at) : null;
};

const trashCount = (raw: unknown): number => {
  const items = (raw as { items?: unknown } | undefined)?.items;
  return Array.isArray(items) ? items.length : 0;
};

/** Bytes used in storage.local; re-read when `dep` changes (trash edits, resets). */
function useBytesInUse(dep: unknown): number | null {
  const [bytes, setBytes] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    chrome.storage.local.getBytesInUse(null).then(
      (n) => alive && setBytes(n),
      () => alive && setBytes(null),
    );
    return () => {
      alive = false;
    };
  }, [dep]);
  return bytes;
}

export function DataSection() {
  const { settings, update } = useSettingsApi();
  const lastBackup = lastBackupText(useStorageKey(Keys.meta).value);
  const [stripQuery, setStripQuery] = useStripQuery();
  const trash = trashCount(useStorageKey(Keys.trash).value);
  const bytes = useBytesInUse(trash);
  const [line, setLine] = useState<Line>(null);

  const fail = (e: unknown) => {
    const err = errorLine(e);
    setLine({ ok: false, text: err.text, detail: err.detail });
  };
  const exportWith = async (run: () => Promise<void>) => {
    try {
      await run();
      setLine(null);
    } catch (e) {
      fail(e);
    }
  };
  // The permission request must run synchronously inside the click: no await before the call.
  const saveAll = () => {
    const done = saveWorkspacesAsBookmarks("named");
    void done.then((r) => setLine({ ok: r.kind === "saved", text: saveResultText(r) }), fail);
  };
  const emptyTrash = async () => {
    try {
      await send("trash.purge", {});
      setLine({ ok: true, text: t("trashEmptied") });
    } catch (e) {
      fail(e);
    }
  };
  const reset = async () => {
    if (await update("data", resetPatch())) setLine({ ok: true, text: t("optResetDone") });
  };

  return (
    <Section id="data" title={t("optData")}>
      <BackupBanner variant="page" onTurnOff={() => update("data", { backupReminderDays: 0 })} />
      <Group title={t("optDataBackup")}>
        <p class={s.hint}>{t("optDataBackupLead")}</p>
        <p class={s.hint}>{t("optDataHtmlHint")}</p>
        <div class={s.row}>
          <button type="button" class={c.btn} onClick={() => void exportWith(exportJsonBackup)}>
            {t("exportBackup")}
          </button>
          <button
            type="button"
            class={c.btn}
            onClick={() => void exportWith(() => exportHtmlBackup(stripQuery))}
          >
            {t("exportHtml")}
          </button>
          <button type="button" class={c.btn} onClick={saveAll}>
            {t("saveAllAsBookmarks")}
          </button>
          <label class={s.toggle}>
            <input
              type="checkbox"
              checked={stripQuery}
              onChange={(e) => setStripQuery((e.currentTarget as HTMLInputElement).checked)}
            />
            <span title={t("stripQueryHint")}>{t("stripQueryStrings")}</span>
          </label>
        </div>
      </Group>
      <Group title={t("importTitle")}>
        <ImportBackup />
      </Group>
      <Suspense fallback={null}>
        <BookmarksSection />
      </Suspense>
      <Group title={t("optBackupGroup")}>
        <NumberField
          label={t("optBackupReminder")}
          hint={t("optBackupReminderHint")}
          value={settings.backupReminderDays}
          {...RANGES.backupReminderDays}
          onCommit={(n) => void update("data", { backupReminderDays: n })}
        />
        <p>{t("optLastBackup", lastBackup ?? t("optLastBackupNever"))}</p>
      </Group>
      <Group title={t("optDataStorage")}>
        <p>{bytes === null ? "…" : t("optDataUsage", formatBytes(bytes))}</p>
        <p>{plural(trash, "optTrashOne", "optTrashMany")}</p>
        <ConfirmAction
          label={t("emptyTrash")}
          prompt={t("optEmptyTrashPrompt", trash)}
          disabled={trash === 0}
          onConfirm={() => void emptyTrash()}
        />
      </Group>
      <Group title={t("optDataReset")}>
        <p class={s.hint}>{t("optResetLead")}</p>
        <ConfirmAction
          label={t("optDataReset")}
          prompt={t("optResetPrompt")}
          onConfirm={() => void reset()}
        />
      </Group>
      <LineView line={line} />
    </Section>
  );
}
