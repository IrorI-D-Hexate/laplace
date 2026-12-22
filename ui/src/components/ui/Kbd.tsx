import type { ReactNode } from "react";
import { cx } from "../../lib/cx";

/** Keyboard shortcut chip. Pass the platform label, e.g. "Ctrl+F" or "⌘F". */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cx(
        "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-line bg-canvas px-1 font-mono text-[10.5px] leading-none text-fg-muted",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
