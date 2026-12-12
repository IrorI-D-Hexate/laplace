import { ArrowLeft, ArrowRight, ArrowUp, ChevronRight, Eye, EyeOff, LayoutGrid, List, RotateCw, Search, Star, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { shortcutLabel, type Command } from "../../lib/keymap";
import type { Crumb } from "../../lib/ipc";
import { pathKey } from "../../lib/entries";
import { useExplorerStore } from "../../stores/explorer";
import { PageHeader } from "../PageHeader";

/** Breadcrumbs collapse to "first / … / last N" past this many segments. */
const MAX_CRUMBS = 5;

export function ExplorerHeader() {
  const s = useExplorerStore();
  const inTrash = s.view === "trash";
  const count = inTrash ? s.trash.length : s.visible.length;
  const favorite = s.isFavorite(s.cwd);

  return (
    <PageHeader
      right={
        <div className="flex items-center gap-1">
          <span className="mr-1 whitespace-nowrap text-xs text-fg-secondary">
            {s.query ? `${count} of ${s.entries.length}` : `${count} item${count === 1 ? "" : "s"}`}
          </span>
          {!inTrash && (
            <>
              <IconButton title="Add to favorites" active={favorite} onClick={() => s.cwd && s.toggleFavorite(s.cwd)}>
                <Star size={15} fill={favorite ? "currentColor" : "none"} />
              </IconButton>
              <IconButton title="Show hidden files" cmd="toggleHidden" active={s.showHidden} onClick={s.toggleHidden}>
                {s.showHidden ? <Eye size={15} /> : <EyeOff size={15} />}
              </IconButton>
              <div className="mx-1 flex rounded-md border border-border p-0.5">
                <IconButton small title="List view" cmd="viewList" active={s.viewMode === "list"} onClick={() => s.setViewMode("list")}>
                  <List size={14} />
                </IconButton>
                <IconButton small title="Grid view" cmd="viewGrid" active={s.viewMode === "grid"} onClick={() => s.setViewMode("grid")}>
                  <LayoutGrid size={14} />
                </IconButton>
              </div>
              <IconButton title="Search in folder" cmd="search" active={s.searchOpen} onClick={s.searchOpen ? s.closeSearch : s.openSearch}>
                <Search size={15} />
              </IconButton>
            </>
          )}
          <IconButton title="Reload" cmd="reload" onClick={() => void s.reload()}>
            <RotateCw size={15} className={s.loading ? "animate-spin" : ""} />
          </IconButton>
        </div>
      }
    >
      <IconButton title="Back" cmd="back" disabled={!inTrash && !s.back.length} onClick={s.goBack}>
        <ArrowLeft size={16} />
      </IconButton>
      <IconButton title="Forward" cmd="forward" disabled={inTrash || !s.forward.length} onClick={s.goForward}>
        <ArrowRight size={16} />
      </IconButton>
      <IconButton title="Parent folder" cmd="parent" disabled={inTrash || !s.parent} onClick={s.goParent}>
        <ArrowUp size={16} />
      </IconButton>
      <div className="ml-1 min-w-0 flex-1">
        {inTrash ? (
          <span className="flex items-center gap-1.5 font-medium">
            <Trash2 size={14} className="text-fg-secondary" /> Trash
          </span>
        ) : (
          <Breadcrumbs crumbs={s.breadcrumbs} onOpen={(c) => void s.navigate(c.dir)} />
        )}
      </div>
    </PageHeader>
  );
}

function Breadcrumbs({ crumbs, onOpen }: { crumbs: Crumb[]; onOpen: (c: Crumb) => void }) {
  const shown: (Crumb | null)[] =
    crumbs.length > MAX_CRUMBS ? [crumbs[0]!, null, ...crumbs.slice(-(MAX_CRUMBS - 2))] : crumbs;
  const hidden = crumbs.length > MAX_CRUMBS ? crumbs.slice(1, crumbs.length - (MAX_CRUMBS - 2)) : [];

  return (
    <nav aria-label="Path" className="flex min-w-0 items-center overflow-hidden">
      {shown.map((c, i) => (
        <span key={c ? pathKey(c.dir) : "ellipsis"} className="flex min-w-0 items-center">
          {i > 0 && <ChevronRight size={13} className="mx-0.5 shrink-0 text-muted" />}
          {c ? (
            <button
              type="button"
              onClick={() => onOpen(c)}
              title={c.dir.path}
              className={
                "truncate rounded px-1.5 py-0.5 hover:bg-bg-hover " +
                (i === shown.length - 1 ? "font-medium text-fg" : "text-fg-secondary")
              }
            >
              {c.name}
            </button>
          ) : (
            <span title={hidden.map((h) => h.name).join(" / ")} className="px-1 text-muted">
              …
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}

function IconButton(props: {
  title: string;
  cmd?: Command;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  small?: boolean;
  children: ReactNode;
}) {
  const { title, cmd, onClick, disabled, active, small, children } = props;
  const label = cmd ? `${title} (${shortcutLabel(cmd)})` : title;
  return (
    <button
      type="button"
      title={label}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={
        `flex ${small ? "size-6" : "size-7"} items-center justify-center rounded-md transition-colors disabled:opacity-35 ` +
        (active ? "bg-accent-light text-accent-strong" : "text-fg-secondary hover:bg-bg-hover")
      }
    >
      {children}
    </button>
  );
}
