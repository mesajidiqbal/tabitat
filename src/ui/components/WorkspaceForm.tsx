/** Inline "new workspace" form: name, colour, empty or from this window's tabs (default: empty). */
import { useId, useState } from "preact/hooks";
import type { Color } from "@/core/model/types";
import { t } from "@/i18n";
import { send } from "@/messaging/client";
import { errorText, switchTo } from "../actions";
import { activeMeta, store } from "../store";
import { COLORS } from "../theme";
import { ColorSwatches } from "./ColorSwatches";
import c from "./controls.module.css";
import s from "./forms.module.css";
import { showToast } from "./Toast";

function nextColor(): Color {
  const used = new Set(Object.values(store.metas.peek()).map((m) => m.color));
  return COLORS.find((x) => x !== "grey" && !used.has(x)) ?? "blue";
}

export function WorkspaceForm({
  onClose,
  switchToNew = false,
}: {
  onClose: () => void;
  /**
   * An empty workspace lands its window in it (popup, side panel: they sit beside the window's
   * tabs). Not on the dashboard: it is a tab of the window, and the switch would close it.
   */
  switchToNew?: boolean;
}) {
  const groupName = useId();
  const [name, setName] = useState("");
  const [color, setColor] = useState<Color>(nextColor);
  const [fromWindow, setFromWindow] = useState(false);
  const canFromWindow = store.windowId.value !== null;
  // On a named workspace the tabs are copied (it keeps them); on Unsorted that one is adopted.
  const copies = activeMeta.value?.kind === "named";
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed === "") return setError(t("errNameRequired"));
    const w = store.windowId.peek();
    setSaving(true);
    setError(null);
    try {
      const created = await send("workspace.create", {
        name: trimmed,
        color,
        ...(fromWindow && w !== null ? { fromWindowId: w } : {}),
      });
      onClose();
      // Empty workspace from the popup / side panel: land in it.
      if (switchToNew && !fromWindow && w !== null) {
        await switchTo(created.id);
        showToast({ message: t("workspaceCreated") });
      }
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  return (
    <form
      class={s.form}
      aria-label={t("newWorkspace")}
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <input
        class={c.input}
        // biome-ignore lint/a11y/noAutofocus: the form is opened on purpose (n / + New)
        autoFocus
        aria-label={t("workspaceName")}
        placeholder={t("workspaceName")}
        maxLength={200}
        value={name}
        onInput={(e) => setName(e.currentTarget.value)}
      />
      <ColorSwatches value={color} onChange={setColor} />
      {canFromWindow && (
        <fieldset class={s.choices}>
          <legend class="sr-only">{t("newWorkspaceContents")}</legend>
          <label class={s.check}>
            <input
              type="radio"
              name={groupName}
              aria-labelledby={`${groupName}-empty-l`}
              aria-describedby={`${groupName}-empty`}
              checked={!fromWindow}
              onChange={() => setFromWindow(false)}
            />
            <span>
              <span id={`${groupName}-empty-l`}>{t("startEmpty")}</span>
              <small id={`${groupName}-empty`} class={s.hint}>
                {t("startEmptyHint")}
              </small>
            </span>
          </label>
          <label class={s.check}>
            <input
              type="radio"
              name={groupName}
              aria-labelledby={`${groupName}-window-l`}
              aria-describedby={`${groupName}-window`}
              checked={fromWindow}
              onChange={() => setFromWindow(true)}
            />
            <span>
              <span id={`${groupName}-window-l`}>
                {copies ? t("copyWindowTabs") : t("saveWindowTabs")}
              </span>
              <small id={`${groupName}-window`} class={s.hint}>
                {copies ? t("copyWindowTabsHint") : t("saveWindowTabsHint")}
              </small>
            </span>
          </label>
        </fieldset>
      )}
      <div class={s.row}>
        <div class={s.buttons}>
          <button type="button" class={c.btn} onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" class={`${c.btn} ${c.primary}`} disabled={saving}>
            {t("create")}
          </button>
        </div>
      </div>
      {error && (
        <p class={s.err} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
