import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { pathKey } from "../../lib/entries";
import { useExplorerStore } from "../../stores/explorer";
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
  }, [focus, cols, virtualizer]);

  return (
    <div ref={scrollRef} className="h-full overflow-y-auto" onClick={(e) => e.target === e.currentTarget && clearSelection()}>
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
              const isSel = selected.has(key);
              return (
                <div
                  key={key}
                  role="gridcell"
                  aria-selected={isSel}
                  title={e.name + (e.linkTarget ? ` → ${e.linkTarget}` : "")}
                  onClick={(ev) => clickEntry(index, { shift: ev.shiftKey, toggle: ev.ctrlKey || ev.metaKey })}
                  onDoubleClick={() => activate(e)}
                  style={{ width: TILE_W - 8, height: TILE_H - 8 }}
                  className={
                    "m-1 flex flex-col items-center gap-1.5 rounded-lg p-2 " +
                    (isSel ? "bg-accent-surface text-fg" : "hover:bg-hover") +
                    (focus === index && !isSel ? " outline outline-1 -outline-offset-1 outline-accent/60" : "") +
                    (e.isHidden ? " opacity-70" : "")
                  }
                >
                  <FileIcon entry={e} size={40} />
                  <span className="line-clamp-2 w-full text-center text-[length:var(--font-size-small)] leading-tight break-all">{e.name}</span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
