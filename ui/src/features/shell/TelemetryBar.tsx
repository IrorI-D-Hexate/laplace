import { X } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { cx } from "../../lib/cx";
import { formatSize } from "../../lib/format";
import { useClipboardStore } from "../../stores/clipboard";
import { entryKey, useExplorerStore } from "../../stores/explorer";
import { cancelRunningTransfer, useFileOpsStore } from "../../stores/fileOps";

/**
 * 26px bottom bar on the frame surface: watch state, item / selection
 * summary, active file transfer progress and the current path.
 */
export function TelemetryBar() {
  const cwd = useExplorerStore((s) => s.cwd);
  const entries = useExplorerStore((s) => s.visible);
  const view = useExplorerStore((s) => s.view);
  const trashCount = useExplorerStore((s) => s.trash.length);
  const selected = useExplorerStore((s) => s.selected);
  const loading = useExplorerStore((s) => s.loading);
  const watchNotice = useExplorerStore((s) => s.watchNotice);
  const error = useExplorerStore((s) => s.error);

  const clipPasting = useClipboardStore((s) => s.pasting);
  const clipTransfer = useClipboardStore((s) => s.activeTransfer);
  const opsTransferring = useFileOpsStore((s) => s.transferring);
  const opsTransfer = useFileOpsStore((s) => s.activeTransfer);

  const sizeLabel = useMemo(() => {
    const picked = selected.size ? entries.filter((e) => selected.has(entryKey(e))) : entries;
    return formatSize(picked.reduce((sum, e) => sum + e.size, 0));
  }, [entries, selected]);

  const inTrash = view === "trash";
  const watching = !inTrash && !!cwd && !watchNotice && !error;
  const count = inTrash ? trashCount : entries.length;

  const transfer = clipTransfer ?? opsTransfer;
  const transferActive = clipPasting || opsTransferring || transfer !== null;
  const progressRatio = transfer
    ? transfer.bytesTotal > 0
      ? transfer.bytesDone / transfer.bytesTotal
      : transfer.filesTotal > 0
        ? transfer.filesDone / transfer.filesTotal
        : 0
    : 0;

  return (
    <footer className="flex h-[var(--telemetry-height)] shrink-0 items-center gap-4 px-3 text-[length:var(--font-size-micro)] text-fg-muted tabular-nums">
      <Item title={watchNotice ?? (watching ? "Folder changes are picked up automatically" : undefined)}>
        <span aria-hidden className={cx("size-1.5 rounded-full", watching ? "bg-ok" : "bg-line-strong")} />
        {watching ? "Watching" : "Watch off"}
      </Item>
      <Item>{loading ? "Loading…" : `${count.toLocaleString()} item${count === 1 ? "" : "s"}`}</Item>
      {selected.size > 0 && <Item>{selected.size.toLocaleString()} selected</Item>}
      {!inTrash && <Item title={selected.size ? "Size of selection" : "Size of files in this folder"}>{sizeLabel}</Item>}

      {transferActive && (
        <div className="flex min-w-0 max-w-[440px] items-center gap-2 text-fg-secondary">
          <ProgressBar value={progressRatio} label="File transfer progress" className="w-20 shrink-0" />
          {transfer && transfer.filesTotal > 0 ? (
            <>
              <span className="shrink-0 whitespace-nowrap tabular-nums">
                {transfer.filesDone.toLocaleString()}/{transfer.filesTotal.toLocaleString()}
                {transfer.bytesTotal > 0 && ` · ${formatSize(transfer.bytesDone)} / ${formatSize(transfer.bytesTotal)}`}
              </span>
              {transfer.currentName && (
                <span title={transfer.currentName} className="min-w-0 truncate text-fg-muted">
                  {transfer.currentName}
                </span>
              )}
            </>
          ) : (
            <span className="shrink-0 whitespace-nowrap">Preparing…</span>
          )}
          <button
            type="button"
            onClick={() => void cancelRunningTransfer()}
            title="Cancel transfer"
            aria-label="Cancel transfer"
            className="flex h-[18px] shrink-0 items-center gap-0.5 rounded-[4px] border border-line bg-panel px-1.5 text-[11px] text-fg-secondary hover:bg-hover hover:text-fg"
          >
            <X size={11} />
            Cancel
          </button>
        </div>
      )}

      <span
        title={inTrash ? "Trash" : cwd?.path}
        className="ml-auto min-w-0 truncate font-mono text-[11px]"
        // Keep the end of long paths visible.
        style={{ direction: "rtl", textAlign: "left" }}
      >
        <bdi>{inTrash ? "Trash" : (cwd?.path ?? "")}</bdi>
      </span>
    </footer>
  );
}

function Item({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <span title={title} className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      {children}
    </span>
  );
}
