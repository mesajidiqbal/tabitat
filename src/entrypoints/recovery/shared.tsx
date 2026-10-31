/** Small helpers for the recovery page. */
import type { SavedTab } from "@/core/model/types";
import { t } from "@/i18n";
import { errorInfo } from "@/ui/actions";
import { hostLabel } from "@/ui/format";
import s from "./recovery.module.css";

export { ConfirmButton } from "@/ui/components/ConfirmButton";

/** Expandable tab list (native <details>). */
export function TabList(p: {
  tabs: ReadonlyArray<Pick<SavedTab, "id" | "url" | "title">>;
  label?: string;
}) {
  // Stored records can be malformed: skip entries that are not objects.
  const tabs = Array.isArray(p.tabs)
    ? p.tabs.filter((x) => typeof x === "object" && x !== null)
    : [];
  return (
    <details class={s.details}>
      <summary>{p.label ?? t("showTabs", tabs.length)}</summary>
      <ol class={s.tabs}>
        {tabs.map((tab) => (
          <li key={tab.id} title={tab.url}>
            {tab.title || tab.url} <span class={s.url}>— {hostLabel(tab.url)}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}

/** `detail`: raw worker / browser message, shown as the line's tooltip. */
export type Status = { kind: "ok" | "err"; text: string; detail?: string } | null;

/** Error status line for a failed action: localized sentence + raw detail. */
export const errStatus = (e: unknown): Status => ({ kind: "err", ...errorInfo(e) });

export function StatusLine({ status }: { status: Status }) {
  if (!status) return null;
  return (
    <p
      class={`${s.notice} ${status.kind === "err" ? s.err : ""}`}
      role={status.kind === "err" ? "alert" : "status"}
      title={status.detail || undefined}
    >
      {status.text}
    </p>
  );
}
