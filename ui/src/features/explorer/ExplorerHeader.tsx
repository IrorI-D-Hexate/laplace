import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Eye,
  EyeOff,
  FilePlus,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  List,
  RotateCw,
  Search,
  Star,
  Trash2,
  Undo2,
} from "lucide-react";
import { IconButton } from "../../components/ui/Button";
import { Kbd } from "../../components/ui/Kbd";
import { ToolbarDivider } from "../../components/ui/PageToolbar";
import { PathBar, type PathSegment } from "../../components/ui/PathBar";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { pathKey } from "../../lib/entries";
import { shortcutLabel } from "../../lib/keymap";
import { useExplorerStore, type ViewMode } from "../../stores/explorer";
import { nextUndoSummary, useFileOpsStore } from "../../stores/fileOps";
import { useJournalStore } from "../../stores/journal";
import { WorkspaceToolbar } from "../shell/WorkspaceToolbar";
import { crumbDropId } from "./dnd";

const VIEW_OPTIONS = [
  { value: "list", label: "List view", content: <List size={14} />, shortcut: shortcutLabel("viewList") },
  { value: "grid", label: "Grid view", content: <LayoutGrid size={14} />, shortcut: shortcutLabel("viewGrid") },
] as const;

export function ExplorerHeader() {
  const s = useExplorerStore();
  const canUndo = useJournalStore((st) => st.canUndo);
  const undoSummary = useJournalStore((st) => nextUndoSummary(st.entries));
  const activeDropId = useFileOpsStore((st) => st.drag?.target?.id ?? st.externalDrop?.target?.id ?? null);
  const { openNewEntry, undo } = useFileOpsStore.getState();
  const inTrash = s.view === "trash";
  const favorite = s.isFavorite(s.cwd);
  const canMutateDir = !inTrash && !!s.cwd && !s.error;

  const segments: PathSegment[] = inTrash
    ? [{ key: "trash", label: "Trash" }]
    : s.breadcrumbs.map((c, i) => {
        const dropId = crumbDropId(i);
        return {
          key: pathKey(c.dir),
          label: c.name,
          title: c.dir.path,
          onSelect: () => void s.navigate(c.dir),
          dropId,
          dropActive: activeDropId === dropId,
        };
      });

  return (
    <WorkspaceToolbar
      trailing={
        <>
          {!inTrash && (
            <>
              <IconButton
                label="New folder"
                shortcut={shortcutLabel("newFolder")}
                disabled={!canMutateDir}
                onClick={() => openNewEntry("dir")}
              >
                <FolderPlus size={15} />
              </IconButton>
              <IconButton label="New file" disabled={!canMutateDir} onClick={() => openNewEntry("file")}>
                <FilePlus size={15} />
              </IconButton>
            </>
          )}
          <IconButton
            label={undoSummary ? `Undo: ${undoSummary}` : "Undo"}
            shortcut={shortcutLabel("undo")}
            disabled={!canUndo}
            onClick={() => void undo()}
          >
            <Undo2 size={15} />
          </IconButton>
          {!inTrash && (
            <>
              <ToolbarDivider />
              <IconButton label={favorite ? "Remove from favorites" : "Add to favorites"} active={favorite} onClick={() => s.cwd && s.toggleFavorite(s.cwd)}>
                <Star size={15} fill={favorite ? "currentColor" : "none"} />
              </IconButton>
              <IconButton
                label={s.showHidden ? "Hide hidden files" : "Show hidden files"}
                shortcut={shortcutLabel("toggleHidden")}
                active={s.showHidden}
                onClick={s.toggleHidden}
              >
                {s.showHidden ? <Eye size={15} /> : <EyeOff size={15} />}
              </IconButton>
              <ToolbarDivider />
              <SegmentedControl<ViewMode> ariaLabel="View" options={VIEW_OPTIONS} value={s.viewMode} onChange={s.setViewMode} />
            </>
          )}
          <IconButton label="Reload" shortcut={shortcutLabel("reload")} onClick={() => void s.reload()}>
            <RotateCw size={15} className={s.loading ? "animate-spin" : ""} />
          </IconButton>
        </>
      }
    >
      <IconButton label="Back" shortcut={shortcutLabel("back")} disabled={!inTrash && !s.back.length} onClick={s.goBack}>
        <ArrowLeft size={16} />
      </IconButton>
      <IconButton label="Forward" shortcut={shortcutLabel("forward")} disabled={inTrash || !s.forward.length} onClick={s.goForward}>
        <ArrowRight size={16} />
      </IconButton>
      <IconButton label="Parent folder" shortcut={shortcutLabel("parent")} disabled={inTrash || !s.parent} onClick={s.goParent}>
        <ArrowUp size={16} />
      </IconButton>
      <PathBar
        className="ml-1 max-w-[880px] flex-1"
        segments={segments}
        leading={inTrash ? <Trash2 size={13} /> : <HardDrive size={13} />}
        trailing={
          !inTrash && (
            <button
              type="button"
              title="Filter this folder"
              aria-pressed={s.searchOpen}
              onClick={s.searchOpen ? s.closeSearch : s.openSearch}
              className={
                "flex h-6 items-center gap-1.5 rounded-[4px] px-1.5 text-fg-muted hover:bg-hover hover:text-fg " +
                (s.searchOpen ? "bg-hover text-fg" : "")
              }
            >
              <Search size={13} />
              <Kbd>{shortcutLabel("search")}</Kbd>
            </button>
          )
        }
      />
    </WorkspaceToolbar>
  );
}
