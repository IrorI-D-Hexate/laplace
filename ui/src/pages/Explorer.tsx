import { useEffect } from "react";
import { PageHeader } from "../components/PageHeader";
import { useExplorerStore } from "../stores/explorer";

export function ExplorerPage() {
  const cwd = useExplorerStore((s) => s.cwd);

  useEffect(() => {
    if (!useExplorerStore.getState().cwd) void useExplorerStore.getState().openInitial();
  }, []);

  return (
    <div className="flex h-full flex-col">
      <PageHeader>
        <span className="truncate text-sm font-medium text-fg">{cwd?.path ?? "Explorer"}</span>
      </PageHeader>
      <div className="flex flex-1 items-center justify-center text-sm text-muted">Explorer</div>
    </div>
  );
}
