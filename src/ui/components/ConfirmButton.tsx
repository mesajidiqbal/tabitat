import { useState } from "preact/hooks";
import { t } from "@/i18n";
import c from "./controls.module.css";

/**
 * Two-step destructive button (recovery page): the first click arms it ("Confirm …") and shows a
 * visible Cancel; there is no timer (WCAG 2.2.1). It disarms on Cancel, Escape, or when focus
 * leaves the pair. The armed state is announced through a polite live region.
 */
export function ConfirmButton(p: {
  label: string;
  confirm: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape / focus-out of the button pair
    <span
      style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-2)" }}
      onKeyDown={(e) => {
        if (armed && e.key === "Escape") {
          e.stopPropagation();
          setArmed(false);
        }
      }}
      onFocusOut={(e) => {
        const next = e.relatedTarget as Node | null;
        if (!next || !e.currentTarget.contains(next)) setArmed(false);
      }}
    >
      <button
        type="button"
        class={`${c.btn} ${c.dangerBtn}`}
        disabled={p.disabled}
        onClick={() => {
          if (!armed) return setArmed(true);
          setArmed(false);
          p.onConfirm();
        }}
      >
        {armed ? p.confirm : p.label}
      </button>
      {armed && (
        <button type="button" class={c.btn} onClick={() => setArmed(false)}>
          {t("cancel")}
        </button>
      )}
      <span class="sr-only" aria-live="polite">
        {armed ? t("confirmAgain") : ""}
      </span>
    </span>
  );
}
