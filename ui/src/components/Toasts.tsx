import { AlertTriangle, Info, X } from "lucide-react";
import { useToastStore } from "../stores/toast";

export function Toasts() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-10 z-50 flex w-96 flex-col gap-2">
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto flex items-start gap-2 rounded-lg border border-border bg-bg px-3 py-2 text-[13px] shadow-lg">
          {t.kind === "error" ? (
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-danger" />
          ) : (
            <Info size={15} className="mt-0.5 shrink-0 text-accent" />
          )}
          <span className="min-w-0 flex-1 break-words">{t.message}</span>
          {t.action && (
            <button type="button" onClick={t.action.run} className="shrink-0 font-medium text-accent-strong hover:underline">
              {t.action.label}
            </button>
          )}
          <button type="button" title="Dismiss" onClick={() => dismiss(t.id)} className="shrink-0 text-muted hover:text-fg">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
