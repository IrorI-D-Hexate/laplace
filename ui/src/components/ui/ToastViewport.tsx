import { AlertTriangle, Info, X } from "lucide-react";

export interface ToastItem {
  id: number;
  kind: "info" | "error";
  message: string;
  action?: { label: string; run: () => void };
}

/** Bottom-right toast stack (above the telemetry bar). */
export function ToastViewport({ toasts, onDismiss }: { toasts: readonly ToastItem[]; onDismiss: (id: number) => void }) {
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-10 z-50 flex w-96 max-w-[calc(100vw-32px)] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === "error" ? "alert" : "status"}
          className="pointer-events-auto flex items-start gap-2.5 rounded-[var(--radius-popover)] border border-line bg-popover px-3 py-2.5 shadow-popover"
        >
          {t.kind === "error" ? (
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-danger" />
          ) : (
            <Info size={15} className="mt-0.5 shrink-0 text-accent" />
          )}
          <span className="min-w-0 flex-1 break-words text-fg">{t.message}</span>
          {t.action && (
            <button type="button" onClick={t.action.run} className="shrink-0 font-medium text-accent-strong hover:underline">
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="Dismiss" title="Dismiss" onClick={() => onDismiss(t.id)} className="shrink-0 text-fg-muted hover:text-fg">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
