import { File, Files, Folder, GitBranch, HardDrive, type LucideIcon } from "lucide-react";
import { useMemo } from "react";
import { formatSize, truncatePath } from "../lib/format";
import { entryKey, useExplorerStore } from "../stores/explorer";

/** 28px status bar bound to the explorer state. */
export function Footer() {
  const cwd = useExplorerStore((s) => s.cwd);
  const entries = useExplorerStore((s) => s.visible);
  const view = useExplorerStore((s) => s.view);
  const trashCount = useExplorerStore((s) => s.trash.length);
  const selected = useExplorerStore((s) => s.selected);
  const loading = useExplorerStore((s) => s.loading);

  const { selectedCount, sizeLabel } = useMemo(() => {
    const picked = selected.size ? entries.filter((e) => selected.has(entryKey(e))) : entries;
    const bytes = picked.reduce((sum, e) => sum + e.size, 0);
    return { selectedCount: selected.size, sizeLabel: formatSize(bytes) };
  }, [entries, selected]);

  // Not wired yet: Git branch (Git page) and storage status (S3 page).
  const gitBranch: string | null = null;
  const storageStatus: string | null = null;

  return (
    <footer className="flex h-7 shrink-0 items-center justify-between border-t border-border bg-footer-bg px-2 text-xs text-footer-text">
      <div className="flex items-center gap-2">
        {gitBranch && <Item icon={GitBranch} label={gitBranch} />}
        {selectedCount > 0 && <Item icon={Files} label={`${selectedCount} selected`} />}
        <Item icon={Folder} label={loading ? "Loading…" : `${view === "trash" ? trashCount : entries.length} items`} />
        <Item icon={File} label={sizeLabel} title={selectedCount ? "Size of selection" : "Size of files in this folder"} />
      </div>
      <div className="flex min-w-0 items-center gap-2">
        {storageStatus && <Item icon={HardDrive} label={storageStatus} />}
        {view === "trash" ? <Item icon={Folder} label="Trash" /> : cwd && <Item icon={Folder} label={truncatePath(cwd.path)} title={cwd.path} />}
      </div>
    </footer>
  );
}

function Item({ icon: Icon, label, title }: { icon: LucideIcon; label: string; title?: string }) {
  return (
    <span title={title ?? label} className="flex h-6 min-w-0 items-center gap-1 rounded px-2 hover:bg-footer-hover">
      <Icon size={12} className="shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}
