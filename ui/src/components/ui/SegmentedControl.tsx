import type { ReactNode } from "react";
import { cx } from "../../lib/cx";

export interface SegmentOption<T extends string> {
  value: T;
  /** Visible content (icon or short text). */
  content: ReactNode;
  /** Accessible name / tooltip. */
  label: string;
  shortcut?: string;
}

/** Exclusive choice between a few options on an inset track. */
export function SegmentedControl<T extends string>(props: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  const { options, value, onChange, ariaLabel } = props;
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="flex h-7 items-center gap-0.5 rounded-[var(--radius-control)] bg-subtle p-0.5">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={o.label}
            title={o.shortcut ? `${o.label} (${o.shortcut})` : o.label}
            onClick={() => onChange(o.value)}
            className={cx(
              "flex h-6 min-w-6 items-center justify-center rounded-[4px] px-1 transition-colors",
              active ? "bg-canvas text-fg shadow-[0_0_0_1px_var(--border-subtle)]" : "text-fg-muted hover:text-fg",
            )}
          >
            {o.content}
          </button>
        );
      })}
    </div>
  );
}
