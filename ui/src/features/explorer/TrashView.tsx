import { RotateCcw, Trash2, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/Button";
import { ContextMenu, type MenuPoint } from "../../components/ui/ContextMenu";
import { Dialog } from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { MenuItem, MenuSeparator } from "../../components/ui/Popover";
import { cx } from "../../lib/cx";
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
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);

  useEffect(() => {
    if (menuAt !== null && !sel.size) setMenuAt(null);
  }, [menuAt, sel.size]);

  if (platform === "macos") {
    return <EmptyState icon={<Trash2 size={28} strokeWidth={1.5} />} title="Trash browsing is not supported on macOS yet" description="Use Finder to manage the Trash." />;
  }

  return (
    <div className="flex h-full flex-col" onContextMenu={(e) => e.preventDefault()}>
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        <Button variant="ghost" icon={<RotateCcw size={13} />} disabled={!sel.size} onClick={() => void restoreTrash()}>
          Restore
        </Button>
        <Button variant="danger" icon={<XCircle size={13} />} disabled={!sel.size} onClick={() => setConfirmPurge(true)}>
          Delete permanently
        </Button>
        <span className="ml-auto pr-1 text-[length:var(--font-size-small)] tabular-nums text-fg-secondary">
          {sel.size ? `${sel.size.toLocaleString()} selected` : ""}
        </span>
      </div>
      {trash.length === 0 ? (
        <EmptyState icon={<Trash2 size={32} strokeWidth={1.5} />} title="Trash is empty" />
      ) : (
        <div className="flex-1 overflow-auto">
          {trash.map((t) => {
            const isSel = sel.has(pathKey(t.id));
            return (
              <div
                key={pathKey(t.id)}
                role="row"
                aria-selected={isSel}
                onClick={(e) => toggleTrashSelection(t.id, e.ctrlKey || e.metaKey)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!useExplorerStore.getState().trashSelected.has(pathKey(t.id))) {
                    toggleTrashSelection(t.id, false);
                  }
                  setMenuAt({ x: e.clientX, y: e.clientY });
                }}
                className={cx("relative flex h-[var(--row-height)] items-center gap-3 px-3", isSel ? "bg-accent-surface" : "hover:bg-hover")}
              >
                {isSel && <span aria-hidden className="absolute inset-y-0 left-0 w-[var(--indicator-width)] bg-accent" />}
                <Trash2 size={14} className="shrink-0 text-fg-muted" />
                <span className="w-64 shrink-0 truncate">{t.name}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-fg-secondary" title={t.originalPath.path}>
                  {t.originalPath.path}
                </span>
                <span className="w-40 shrink-0 text-right text-[length:var(--font-size-small)] tabular-nums text-fg-secondary">
                  {t.deletedAt ? formatDate(t.deletedAt * 1000) : "—"}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <ContextMenu at={sel.size ? menuAt : null} onClose={() => setMenuAt(null)} label="Trash item actions">
        <MenuItem
          icon={RotateCcw}
          label="Restore"
          onSelect={() => {
            setMenuAt(null);
            void restoreTrash();
          }}
        />
        <MenuSeparator />
        <MenuItem
          icon={XCircle}
          label="Delete permanently"
          danger
          onSelect={() => {
            setMenuAt(null);
            setConfirmPurge(true);
          }}
        />
      </ContextMenu>

      <Dialog
        open={confirmPurge && sel.size > 0}
        title="Delete permanently?"
        onClose={() => setConfirmPurge(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmPurge(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              className="border border-line"
              onClick={() => {
                setConfirmPurge(false);
                void purgeTrash(true);
              }}
            >
              Delete permanently
            </Button>
          </>
        }
      >
        <p className="text-[length:var(--font-size-small)] tabular-nums text-fg-secondary">
          Permanently delete {sel.size.toLocaleString()} {sel.size === 1 ? "item" : "items"} from the Trash? This cannot
          be undone.
        </p>
      </Dialog>
    </div>
  );
}
