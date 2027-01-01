import type { ReactNode } from "react";

/**
 * Dashed-frame tint over a drop area with a centered label. Ignores the
 * pointer, so hit-testing still reaches the targets underneath.
 */
export function DropOverlay({ icon, label }: { icon?: ReactNode; label: ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-[var(--radius-popover)] border-2 border-dashed border-accent bg-accent-surface/50">
      <div className="flex max-w-[80%] items-center gap-2 rounded-[var(--radius-popover)] border border-line bg-popover px-3 py-2 text-fg shadow-popover">
        {icon && <span className="flex shrink-0 text-accent">{icon}</span>}
        <span className="min-w-0 truncate">{label}</span>
      </div>
    </div>
  );
}
