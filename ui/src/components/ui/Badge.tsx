import type { ReactNode } from "react";
import { cx } from "../../lib/cx";

export type BadgeTone = "neutral" | "accent" | "danger" | "ok";

const TONES: Record<BadgeTone, string> = {
  neutral: "border-line bg-subtle text-fg-secondary",
  accent: "border-transparent bg-accent-surface text-accent-strong",
  danger: "border-transparent bg-subtle text-danger",
  ok: "border-transparent bg-subtle text-ok",
};

/** Small status / metadata label with tabular numerals. */
export function Badge({ tone = "neutral", children, className }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-[4px] border px-1.5 text-[11px] font-medium tabular-nums",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
