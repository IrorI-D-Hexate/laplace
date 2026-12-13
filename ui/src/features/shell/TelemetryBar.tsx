import { useMemo, type ReactNode } from "react";
import { cx } from "../../lib/cx";
import { formatSize } from "../../lib/format";
import { entryKey, useExplorerStore } from "../../stores/explorer";

/**
 * 26px bottom bar on the frame surface: watch state, item / selection
 * summary and the current path. Git branch and transfer jobs join here in
 * later milestones.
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

  const sizeLabel = useMemo(() => {
    const picked = selected.size ? entries.filter((e) => selected.has(entryKey(e))) : entries;
    return formatSize(picked.reduce((sum, e) => sum + e.size, 0));
  }, [entries, selected]);

  const inTrash = view === "trash";
  const watching = !inTrash && !!cwd && !watchNotice && !error;
  const count = inTrash ? trashCount : entries.length;

  return (
    <footer className="flex h-[var(--telemetry-height)] shrink-0 items-center gap-4 px-3 text-[length:var(--font-size-micro)] text-fg-muted tabular-nums">
      <Item title={watchNotice ?? (watching ? "Folder changes are picked up automatically" : undefined)}>
        <span aria-hidden className={cx("size-1.5 rounded-full", watching ? "bg-ok" : "bg-line-strong")} />
        {watching ? "Watching" : "Watch off"}
      </Item>
      <Item>{loading ? "Loading…" : `${count.toLocaleString()} item${count === 1 ? "" : "s"}`}</Item>
      {selected.size > 0 && <Item>{selected.size.toLocaleString()} selected</Item>}
      {!inTrash && <Item title={selected.size ? "Size of selection" : "Size of files in this folder"}>{sizeLabel}</Item>}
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
