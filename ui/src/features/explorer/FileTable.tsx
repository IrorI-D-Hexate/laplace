import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { InlineInput } from "../../components/ui/InlineInput";
import { cx } from "../../lib/cx";
import { kindLabel, pathKey, stemRange, truncateMiddle } from "../../lib/entries";
import { formatDate, formatSize } from "../../lib/format";
import { isDirLike, type FileEntry, type SortKey } from "../../lib/ipc";
import { useIsCut } from "../../stores/clipboard";
import { MIN_COLUMN_WIDTH, useExplorerStore, type ColumnWidths } from "../../stores/explorer";
import { useFileOpsStore } from "../../stores/fileOps";
import { beginEntryDrag, rowDropId, useDropActive } from "./dnd";
import { FileIcon } from "./FileIcon";

const ROW_H = 32;
const HEADER_H = 30;
/** Padding + icon + gap inside the name cell. */
const NAME_CHROME = 12 + 15 + 8 + 12;

const COLUMNS: { key: keyof ColumnWidths; label: string; sort: SortKey; align: "left" | "right" }[] = [
  { key: "name", label: "Name", sort: "name", align: "left" },
  { key: "size", label: "Size", sort: "size", align: "right" },
  { key: "modified", label: "Modified", sort: "modified", align: "left" },
  { key: "kind", label: "Kind", sort: "kind", align: "left" },
];

let cachedFont: string | null = null;
const bodyFont = () => (cachedFont ??= `13px ${getComputedStyle(document.body).fontFamily}`);

export function FileTable() {
  const visible = useExplorerStore((s) => s.visible);
  const selected = useExplorerStore((s) => s.selected);
  const focus = useExplorerStore((s) => s.focus);
  const revealSeq = useExplorerStore((s) => s.revealSeq);
  const sortKey = useExplorerStore((s) => s.sortKey);
  const sortAsc = useExplorerStore((s) => s.sortAsc);
  const storedColumns = useExplorerStore((s) => s.columns);
  const renaming = useFileOpsStore((s) => s.renaming);
  const { setSort, setColumnWidth, clickEntry, activate, clearSelection } = useExplorerStore.getState();

  // Live widths while dragging; committed to the store on pointer up.
  const [drag, setDrag] = useState<Partial<ColumnWidths>>({});
  const columns = useMemo(() => ({ ...storedColumns, ...drag }), [storedColumns, drag]);
  const totalWidth = columns.name + columns.size + columns.modified + columns.kind;

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 12,
    scrollMargin: HEADER_H,
  });

  useEffect(() => {
    if (focus == null) return;
    virtualizer.scrollToIndex(focus, { align: "auto" });
    const el = scrollRef.current;
    if (!el) return;
    const top = focus * ROW_H;
    const bottom = (focus + 1) * ROW_H + HEADER_H;
    if (el.scrollTop > top) el.scrollTop = top;
    else if (el.scrollTop + el.clientHeight < bottom) el.scrollTop = bottom - el.clientHeight;
  }, [focus, revealSeq, virtualizer]);

  const startResize = (col: keyof ColumnWidths) => (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    // CSS pixels throughout: no OS/window coordinates, so fractional scaling is safe.
    const startX = e.clientX;
    const startW = columns[col];
    let latest = startW;
    const move = (ev: PointerEvent) => {
      latest = Math.max(MIN_COLUMN_WIDTH, startW + ev.clientX - startX);
      setDrag({ [col]: latest });
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      setColumnWidth(col, latest);
      setDrag({});
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  const openEntryMenu = (ev: ReactMouseEvent, index: number, entry: FileEntry) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (!useExplorerStore.getState().selected.has(pathKey(entry))) {
      clickEntry(index, { shift: false, toggle: false });
    }
    const entries = useExplorerStore.getState().selectedEntries();
    const ops = useFileOpsStore.getState();
    ops.cancelRename();
    ops.openMenu({ x: ev.clientX, y: ev.clientY, target: "entries", entries });
  };

  const font = bodyFont();
  const nameWidth = columns.name - NAME_CHROME;

  return (
    <div
      ref={scrollRef}
      className="relative h-full overflow-auto"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('[role="row"]')) clearSelection();
      }}
    >
      <div style={{ minWidth: totalWidth }} className="min-w-full">
        <div
          role="row"
          style={{ height: HEADER_H }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className="sticky top-0 z-10 flex border-b border-line bg-canvas text-[length:var(--font-size-small)] text-fg-muted"
        >
          {COLUMNS.map((c) => (
            <div key={c.key} role="columnheader" style={{ width: columns[c.key] }} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setSort(c.sort)}
                className={`flex h-full w-full items-center gap-1 px-3 hover:bg-hover ${c.align === "right" ? "justify-end" : ""}`}
              >
                <span className={sortKey === c.sort ? "font-medium text-fg-secondary" : ""}>{c.label}</span>
                {sortKey === c.sort && (sortAsc ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
              </button>
              <div
                role="separator"
                aria-orientation="vertical"
                title="Drag to resize"
                onPointerDown={startResize(c.key)}
                className="absolute right-0 top-1 bottom-1 w-1.5 cursor-col-resize border-r border-line hover:border-accent"
              />
            </div>
          ))}
          <div className="flex-1" />
        </div>

        <div role="rowgroup" style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {virtualizer.getVirtualItems().map((row) => {
            const e = visible[row.index]!;
            const key = pathKey(e);
            const isSel = selected.has(key);
            return (
              <Row
                key={key}
                entry={e}
                index={row.index}
                top={row.start - HEADER_H}
                selected={isSel}
                focused={focus === row.index}
                renaming={renaming === key}
                columns={columns}
                displayName={truncateMiddle(e.name, nameWidth, font)}
                onClick={(ev) => clickEntry(row.index, { shift: ev.shiftKey, toggle: ev.ctrlKey || ev.metaKey })}
                onDoubleClick={() => activate(e)}
                onContextMenu={(ev) => openEntryMenu(ev, row.index, e)}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Row(props: {
  entry: FileEntry;
  index: number;
  top: number;
  selected: boolean;
  focused: boolean;
  renaming: boolean;
  columns: ColumnWidths;
  displayName: string;
  onClick: (e: ReactMouseEvent) => void;
  onDoubleClick: () => void;
  onContextMenu: (e: ReactMouseEvent) => void;
}) {
  const { entry: e, index, top, selected, focused, renaming, columns, displayName, onClick, onDoubleClick, onContextMenu } = props;
  const isCut = useIsCut(e);
  const dropId = isDirLike(e) && !e.isBrokenLink ? rowDropId(e) : undefined;
  const dropActive = useDropActive(dropId);

  return (
    <div
      role="row"
      aria-selected={selected}
      data-drop-id={dropId}
      title={e.name + (e.linkTarget ? ` → ${e.linkTarget}` : "")}
      onPointerDown={(ev) => beginEntryDrag(ev, index)}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      style={{ height: ROW_H, transform: `translateY(${top}px)` }}
      className={cx(
        "absolute left-0 flex w-full items-center",
        dropActive
          ? "bg-accent-surface outline outline-1 -outline-offset-1 outline-accent"
          : selected
            ? "bg-accent-surface"
            : "hover:bg-hover",
        focused && !selected && !dropActive && "outline outline-1 -outline-offset-1 outline-accent/60",
        isCut ? "opacity-50" : e.isHidden && "opacity-70",
      )}
    >
      {selected && <span aria-hidden className="absolute inset-y-0 left-0 w-[var(--indicator-width)] bg-accent" />}
      <div style={{ width: columns.name }} className="flex shrink-0 items-center gap-2 overflow-hidden px-3">
        <FileIcon entry={e} />
        {renaming ? (
          <InlineInput
            initialValue={e.name}
            selectRange={stemRange(e.name, isDirLike(e))}
            ariaLabel={`Rename ${e.name}`}
            onCommit={(val, reason) => useFileOpsStore.getState().commitRename(e, val, reason)}
            onCancel={() => useFileOpsStore.getState().cancelRename()}
            className="min-w-0 flex-1"
          />
        ) : (
          <span className={cx("whitespace-nowrap", e.isBrokenLink && "text-danger line-through")}>{displayName}</span>
        )}
      </div>
      <div style={{ width: columns.size }} className="shrink-0 truncate px-3 text-right text-[length:var(--font-size-small)] tabular-nums text-fg-secondary">
        {isDirLike(e) ? "—" : formatSize(e.size)}
      </div>
      <div style={{ width: columns.modified }} className="shrink-0 truncate px-3 text-[length:var(--font-size-small)] tabular-nums text-fg-secondary">
        {formatDate(e.modified)}
      </div>
      <div style={{ width: columns.kind }} className="shrink-0 truncate px-3 text-[length:var(--font-size-small)] text-fg-secondary">
        {kindLabel(e)}
      </div>
    </div>
  );
}
