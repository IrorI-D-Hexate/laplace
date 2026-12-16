import { cx } from "../../lib/cx";

/** Thin determinate progress track. `value` is clamped to 0…1. */
export function ProgressBar({ value, label, className }: { value: number; label?: string; className?: string }) {
  const v = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
      className={cx("h-1 overflow-hidden rounded-full bg-line", className)}
    >
      <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${v * 100}%` }} />
    </div>
  );
}
