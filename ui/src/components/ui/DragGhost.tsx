import type { ReactNode } from "react";

/**
 * Badge that follows the pointer during a drag (pointer-events disabled so
 * hit-testing sees what is underneath). `badge` marks the operation, e.g. a
 * "Copy" chip while the copy modifier is held.
 */
export function DragGhost(props: { x: number; y: number; icon?: ReactNode; label: string; badge?: ReactNode }) {
  const { x, y, icon, label, badge } = props;
  return (
    <div
      aria-hidden
      style={{ transform: `translate(${x + 14}px, ${y + 14}px)` }}
      className="pointer-events-none fixed top-0 left-0 z-[70] flex max-w-[280px] items-center gap-2 rounded-[var(--radius-popover)] border border-line bg-popover px-2.5 py-1.5 text-fg shadow-popover"
    >
      {icon && <span className="flex shrink-0">{icon}</span>}
      <span className="min-w-0 truncate tabular-nums">{label}</span>
      {badge && (
        <span className="flex shrink-0 items-center gap-1 rounded-[4px] bg-accent-surface px-1.5 text-[length:var(--font-size-micro)] font-medium text-accent-strong">
          {badge}
        </span>
      )}
    </div>
  );
}
