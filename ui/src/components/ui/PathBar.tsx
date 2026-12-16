import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../../lib/cx";

export interface PathSegment {
  key: string;
  label: string;
  title?: string;
  onSelect?: () => void;
  /** Rendered as `data-drop-id` so a pointer-drag owner can hit-test the segment. */
  dropId?: string;
  /** Highlight as the current drop target. */
  dropActive?: boolean;
}

/**
 * Inset capsule breadcrumb / address bar. Long paths collapse to
 * "first › … › last N"; the hidden segments appear in the ellipsis tooltip.
 */
export function PathBar(props: {
  segments: readonly PathSegment[];
  /** Shown before the first segment (e.g. a place icon). */
  leading?: ReactNode;
  /** Right end of the capsule (e.g. a filter trigger with a Kbd hint). */
  trailing?: ReactNode;
  maxSegments?: number;
  className?: string;
}) {
  const { segments, leading, trailing, maxSegments = 5, className } = props;
  const collapse = segments.length > maxSegments;
  const tail = maxSegments - 2;
  const shown: (PathSegment | null)[] = collapse ? [segments[0]!, null, ...segments.slice(-tail)] : [...segments];
  const hidden = collapse ? segments.slice(1, segments.length - tail) : [];

  return (
    <div
      className={cx(
        "flex h-8 min-w-0 items-center gap-1 rounded-[var(--radius-control)] border border-line bg-subtle pr-1 pl-2",
        className,
      )}
    >
      {leading && <span className="flex shrink-0 text-fg-muted">{leading}</span>}
      <nav aria-label="Path" className="flex min-w-0 flex-1 items-center overflow-hidden">
        {shown.map((s, i) => (
          <span key={s ? s.key : "…"} className={cx("flex items-center", i === shown.length - 1 ? "min-w-0" : "min-w-0 shrink")}>
            {i > 0 && <ChevronRight size={12} className="mx-0.5 shrink-0 text-fg-muted" />}
            {s ? (
              <button
                type="button"
                onClick={s.onSelect}
                title={s.title ?? s.label}
                aria-current={i === shown.length - 1 ? "location" : undefined}
                data-drop-id={s.dropId}
                className={cx(
                  "truncate rounded-[4px] px-1.5 py-0.5",
                  s.dropActive ? "bg-accent-surface text-accent-strong outline outline-1 outline-accent" : "hover:bg-hover",
                  !s.dropActive && (i === shown.length - 1 ? "font-medium text-fg" : "text-fg-secondary"),
                )}
              >
                {s.label}
              </button>
            ) : (
              <span title={hidden.map((h) => h.label).join(" / ")} className="px-1 text-fg-muted">
                …
              </span>
            )}
          </span>
        ))}
      </nav>
      {trailing && <span className="flex shrink-0 items-center">{trailing}</span>}
    </div>
  );
}
