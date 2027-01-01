import type { ReactNode } from "react";

/**
 * 44px command header at the top of a workspace canvas.
 * `children` fill the left/center; `trailing` is right-aligned.
 */
export function PageToolbar({ children, trailing }: { children: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="flex h-[var(--toolbar-height)] shrink-0 items-center gap-2 border-b border-line bg-panel px-2.5">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{children}</div>
      {trailing && <div className="flex shrink-0 items-center gap-1">{trailing}</div>}
    </div>
  );
}

/** 1px vertical divider between toolbar groups. */
export function ToolbarDivider() {
  return <div aria-hidden className="mx-1 h-4 w-px bg-line" />;
}
