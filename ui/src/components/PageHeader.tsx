import type { ReactNode } from "react";
import { usePlatform } from "../lib/platform";
import { AccountMenu } from "./AccountMenu";

/**
 * Per-page header row. On Linux (native title bar, no unified toolbar) the
 * account button lives at the right end of this row instead of in an extra
 * empty bar below the window title.
 */
export function PageHeader({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const platform = usePlatform();
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-bg px-3">
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      {right}
      {platform !== "macos" && <AccountMenu />}
    </div>
  );
}
