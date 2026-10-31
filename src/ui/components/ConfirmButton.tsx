import { useEffect, useState } from "preact/hooks";
import c from "./controls.module.css";

/**
 * Two-step destructive button: first click arms it ("Confirm …") for 4 s (recovery page,
 * backup import).
 */
export function ConfirmButton(p: {
  label: string;
  confirm: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(id);
  }, [armed]);
  return (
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
  );
}
