import type { ReactNode } from "react";
import { PageToolbar, ToolbarDivider } from "../../components/ui/PageToolbar";
import { usePlatform } from "../../lib/platform";
import { AccountHub } from "./AccountHub";

/**
 * PageToolbar used by every workspace. On Linux / Windows (native title bar)
 * the AccountHub sits at its right end; on macOS it lives in the drag strip
 * instead, so it is not repeated here.
 */
export function WorkspaceToolbar({ children, trailing }: { children: ReactNode; trailing?: ReactNode }) {
  const showHub = usePlatform() !== "macos";
  return (
    <PageToolbar
      trailing={
        trailing || showHub ? (
          <>
            {trailing}
            {trailing && showHub && <ToolbarDivider />}
            {showHub && <AccountHub />}
          </>
        ) : undefined
      }
    >
      {children}
    </PageToolbar>
  );
}
