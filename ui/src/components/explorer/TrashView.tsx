import { RotateCcw, Trash2, XCircle } from "lucide-react";
import { pathKey } from "../../lib/entries";
import { formatDate } from "../../lib/format";
import { platform } from "../../lib/platform";
import { useExplorerStore } from "../../stores/explorer";

/**
 * Virtual view of the FreeDesktop trash (files + .trashinfo metadata,
 * possibly spread over several partitions), listed through the backend
 * rather than by opening ~/.local/share/Trash directly.
 */
export function TrashView() {
  const trash = useExplorerStore((s) => s.trash);
  const sel = useExplorerStore((s) => s.trashSelected);
  const { toggleTrashSelection, restoreTrash, purgeTrash } = useExplorerStore.getState();

  if (platform === "macos") {
    return <p className="p-6 text-center text-sm text-fg-secondary">Browsing the Trash is not supported on macOS yet. Use Finder.</p>;
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3">
        <button
          type="button"
          disabled={!sel.size}
          onClick={() => void restoreTrash()}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs hover:bg-bg-hover disabled:opacity-40"
        >
          <RotateCcw size={13} /> Restore
        </button>
        <button
          type="button"
          disabled={!sel.size}
          onClick={() => void purgeTrash()}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-danger hover:bg-bg-hover disabled:opacity-40"
        >
          <XCircle size={13} /> Delete permanently
        </button>
        <span className="ml-auto text-xs text-fg-secondary">{sel.size ? `${sel.size} selected` : ""}</span>
      </div>
      {trash.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-fg-secondary">
          <Trash2 size={32} strokeWidth={1.5} className="text-muted" />
          <p className="text-sm">Trash is empty</p>
        </div>
      ) : (
        <div className="flex-1 overflow-auto">
          {trash.map((t, i) => {
            const isSel = sel.has(pathKey(t.id));
            return (
              <div
                key={pathKey(t.id)}
                onClick={(e) => toggleTrashSelection(t.id, e.ctrlKey || e.metaKey)}
                className={
                  "flex h-7 items-center gap-3 px-3 " +
                  (isSel ? "bg-accent-light" : `${i % 2 ? "bg-bg-secondary" : "bg-bg"} hover:bg-bg-hover`)
                }
              >
                <Trash2 size={14} className="shrink-0 text-fg-secondary" />
                <span className="w-64 shrink-0 truncate">{t.name}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-fg-secondary" title={t.originalPath.path}>
                  {t.originalPath.path}
                </span>
                <span className="w-40 shrink-0 text-right text-xs text-fg-secondary">
                  {t.deletedAt ? formatDate(t.deletedAt * 1000) : "—"}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
