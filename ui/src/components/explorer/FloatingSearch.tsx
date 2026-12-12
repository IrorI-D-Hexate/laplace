import { Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useExplorerStore } from "../../stores/explorer";

/** Floating filter for the current folder (NFC-normalized, see lib/entries). */
export function FloatingSearch() {
  const open = useExplorerStore((s) => s.searchOpen);
  const query = useExplorerStore((s) => s.query);
  const matches = useExplorerStore((s) => s.visible.length);
  const total = useExplorerStore((s) => s.entries.length);
  const { setQuery, closeSearch, moveFocus, activateFocused } = useExplorerStore.getState();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  if (!open) return null;

  return (
    <div className="absolute right-4 top-3 z-20 flex w-80 items-center gap-2 rounded-lg border border-border bg-bg px-3 py-2 shadow-lg">
      <Search size={14} className="shrink-0 text-muted" />
      <input
        ref={input}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            closeSearch();
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            moveFocus(e.key === "ArrowDown" ? 1 : -1, false);
          } else if (e.key === "Enter") {
            e.preventDefault();
            activateFocused();
          }
          e.stopPropagation();
        }}
        placeholder="Filter this folder…"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-muted"
      />
      {query && (
        <span className="shrink-0 text-xs tabular-nums text-fg-secondary">
          {matches}/{total}
        </span>
      )}
      <button type="button" title="Close (Esc)" onClick={closeSearch} className="shrink-0 rounded p-0.5 text-muted hover:bg-bg-hover hover:text-fg">
        <X size={14} />
      </button>
    </div>
  );
}
