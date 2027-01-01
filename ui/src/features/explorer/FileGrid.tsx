import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { InlineInput } from "../../components/ui/InlineInput";
import { cx } from "../../lib/cx";
import { pathKey, stemRange } from "../../lib/entries";
import { isDirLike, type FileEntry } from "../../lib/ipc";
import { useIsCut } from "../../stores/clipboard";
import { useExplorerStore } from "../../stores/explorer";
import { useFileOpsStore } from "../../stores/fileOps";
import { beginEntryDrag, rowDropId, useDropActive } from "./dnd";
import { FileIcon } from "./FileIcon";

const TILE_W = 112;
const TILE_H = 104;
const PAD = 12;

/**
 * Virtualized grid: rows of tiles, column count from the container width.
 * The GPUI version rendered every tile; this one only renders visible rows.
 */
export function FileGrid() {
  const visible = useExplorerStore((s) => s.visible);
  const selected = useExplorerStore((s) => s.selected);
  const focus = useExplorerStore((s) => s.focus);
  const revealSeq = useExplorerStore((s) => s.revealSeq);
  const renaming = useFileOpsStore((s) => s.renaming);
  const { clickEntry, activate, clearSelection, setGridColumns } = useExplorerStore.getState();

  const scrollRef = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(1);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      const n = Math.max(1, Math.floor((el.clientWidth - PAD * 2) / TILE_W));
      setCols(n);
      setGridColumns(n);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [setGridColumns]);

  const rowCount = Math.ceil(visible.length / cols);
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => TILE_H,
    overscan: 4,
    paddingStart: PAD,
    paddingEnd: PAD,
  });

  useEffect(() => {
    if (focus != null) virtualizer.scrollToIndex(Math.floor(focus / cols), { align: "auto" });
  }, [focus, cols, revealSeq, virtualizer]);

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

  return (
    <div
      ref={scrollRef}
      className="h-full overflow-y-auto"
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('[role="gridcell"]')) clearSelection();
      }}
    >
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((row) => (
          <div
            key={row.key}
            style={{ transform: `translateY(${row.start}px)`, height: TILE_H, paddingLeft: PAD }}
            className="absolute left-0 flex w-full"
          >
            {visible.slice(row.index * cols, row.index * cols + cols).map((e, i) => {
              const index = row.index * cols + i;
              const key = pathKey(e);
              return (
                <GridTile
                  key={key}
                  entry={e}
                  index={index}
                  selected={selected.has(key)}
                  focused={focus === index}
                  renaming={renaming === key}
                  onClick={(ev) => clickEntry(index, { shift: ev.shiftKey, toggle: ev.ctrlKey || ev.metaKey })}
                  onDoubleClick={() => activate(e)}
                  onContextMenu={(ev) => openEntryMenu(ev, index, e)}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function GridTile(props: {
  entry: FileEntry;
  index: number;
  selected: boolean;
  focused: boolean;
  renaming: boolean;
  onClick: (e: ReactMouseEvent) => void;
  onDoubleClick: () => void;
  onContextMenu: (e: ReactMouseEvent) => void;
}) {
  const { entry: e, index, selected, focused, renaming, onClick, onDoubleClick, onContextMenu } = props;
  const isCut = useIsCut(e);
  const dropId = isDirLike(e) && !e.isBrokenLink ? rowDropId(e) : undefined;
  const dropActive = useDropActive(dropId);

  return (
    <div
      role="gridcell"
      aria-selected={selected}
      data-drop-id={dropId}
      title={e.name + (e.linkTarget ? ` → ${e.linkTarget}` : "")}
      onPointerDown={(ev) => beginEntryDrag(ev, index)}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      style={{ width: TILE_W - 8, height: TILE_H - 8 }}
      className={cx(
        "m-1 flex flex-col items-center gap-1.5 rounded-lg p-2",
        dropActive
          ? "bg-accent-surface text-fg outline outline-1 -outline-offset-1 outline-accent"
          : selected
            ? "bg-accent-surface text-fg"
            : "hover:bg-hover",
        focused && !selected && !dropActive && "outline outline-1 -outline-offset-1 outline-accent/60",
        isCut ? "opacity-50" : e.isHidden && "opacity-70",
      )}
    >
      <FileIcon entry={e} size={40} />
      {renaming ? (
        <InlineInput
          initialValue={e.name}
          selectRange={stemRange(e.name, isDirLike(e))}
          ariaLabel={`Rename ${e.name}`}
          onCommit={(val, reason) => useFileOpsStore.getState().commitRename(e, val, reason)}
          onCancel={() => useFileOpsStore.getState().cancelRename()}
          className="w-full text-center text-[length:var(--font-size-small)]"
        />
      ) : (
        <span
          className={cx(
            "line-clamp-2 w-full text-center text-[length:var(--font-size-small)] leading-tight break-all",
            e.isBrokenLink && "text-danger line-through",
          )}
        >
          {e.name}
        </span>
      )}
    </div>
  );
}
