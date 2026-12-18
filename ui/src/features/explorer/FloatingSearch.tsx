import { Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Input } from "../../components/ui/Input";
import { Kbd } from "../../components/ui/Kbd";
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
    <div className="absolute top-3 right-4 z-20 w-80 rounded-[var(--radius-popover)] bg-popover shadow-popover">
      <Input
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
        aria-label="Filter this folder"
        wrapperClassName="h-9 bg-popover"
        leading={<Search size={14} />}
        trailing={
          <>
            {query && (
              <span className="text-[length:var(--font-size-small)] tabular-nums text-fg-secondary">
                {matches.toLocaleString()} of {total.toLocaleString()}
              </span>
            )}
            <Kbd>Esc</Kbd>
            <button type="button" aria-label="Close filter" title="Close (Esc)" onClick={closeSearch} className="rounded-[4px] p-0.5 text-fg-muted hover:bg-hover hover:text-fg">
              <X size={14} />
            </button>
          </>
        }
      />
    </div>
  );
}
