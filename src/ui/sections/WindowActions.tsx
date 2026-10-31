/** "Suspend others" and, when there are any, "Close N dupes" (with Undo) for the current window. */
import { useRef } from "preact/hooks";
import { plural, t } from "@/i18n";
import c from "../components/controls.module.css";
import { IconDupes, IconSleep } from "../icons";
import { busy, store, windowDuplicates } from "../store";
import { closeDuplicates, suspendOthers } from "../tabActions";
import s from "./sections.module.css";

export function WindowActions() {
  const w = store.windowId.value;
  const dupes = windowDuplicates.value;
  const disabled = w === null || busy.value;
  const suspend = useRef<HTMLButtonElement>(null);
  /** The button goes once nothing is left to close: keep focus in the toolbar. */
  const close = async () => {
    await closeDuplicates();
    const ae = document.activeElement;
    if (ae === null || ae === document.body || !ae.isConnected) suspend.current?.focus();
  };
  return (
    <div class={s.windowActions}>
      <button
        ref={suspend}
        type="button"
        class={c.btn}
        disabled={disabled}
        onClick={() => void suspendOthers()}
      >
        <IconSleep size={14} />
        {t("suspendOthers")}
      </button>
      {/* Only when there is something to close (C3.P4): no dead "Close 0 dupes" button. */}
      {dupes > 0 && (
        <button type="button" class={c.btn} disabled={disabled} onClick={() => void close()}>
          <IconDupes size={14} />
          {plural(dupes, "closeDupesOne", "closeDupesMany")}
        </button>
      )}
    </div>
  );
}
