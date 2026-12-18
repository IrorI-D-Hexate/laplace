import type { ReactNode } from "react";
import { cx } from "../../lib/cx";

export interface Property {
  /** Empty label continues the previous row. */
  label: string;
  value: ReactNode;
  mono?: boolean;
  /** Allow text selection (paths, hashes). */
  selectable?: boolean;
}

/** Two-column aligned metadata table. */
export function PropertyList({ items, className }: { items: readonly Property[]; className?: string }) {
  return (
    <dl
      className={cx(
        "grid grid-cols-[minmax(72px,auto)_1fr] gap-x-4 gap-y-1.5 text-[length:var(--font-size-small)] tabular-nums",
        className,
      )}
    >
      {items.map((p, i) => (
        <div key={i} className="contents">
          <dt className="text-fg-muted">{p.label}</dt>
          <dd className={cx("min-w-0 break-all text-fg", p.mono && "font-mono text-[11.5px]", p.selectable && "select-text")}>
            {p.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
