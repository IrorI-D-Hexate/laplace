import { AlertTriangle, Files, FolderInput, FolderOpen, Loader, RefreshCwOff } from "lucide-react";
import { useEffect } from "react";
import { DragGhost } from "../../components/ui/DragGhost";
import { DropOverlay } from "../../components/ui/DropOverlay";
import { EmptyState } from "../../components/ui/EmptyState";
import { Pane, PaneGroup, PaneHandle } from "../../components/ui/PaneLayout";
import { displayName, pathKey } from "../../lib/entries";
import { onDirChanged } from "../../lib/ipc";
import { commandFor, isTypingTarget } from "../../lib/keymap";
import { useAppStore } from "../../stores/app";
import { useExplorerStore } from "../../stores/explorer";
import { useFileOpsStore } from "../../stores/fileOps";
import { useJournalStore } from "../../stores/journal";
import { useExternalDrop } from "./dnd";
import { ExplorerContextMenu } from "./ExplorerContextMenu";
import { ConflictDialog, NewEntryDialog } from "./ExplorerDialogs";
import { ExplorerHeader } from "./ExplorerHeader";
import { FileGrid } from "./FileGrid";
import { FileIcon } from "./FileIcon";
import { FileTable } from "./FileTable";
import { FloatingSearch } from "./FloatingSearch";
import { PreviewPane } from "./PreviewPane";
import { Sidebar } from "./Sidebar";
import { TrashView } from "./TrashView";

/** Explorer workspace: places sidebar, listing, and the inspector. */
export function ExplorerWorkspace() {
  const view = useExplorerStore((s) => s.view);
  const cwd = useExplorerStore((s) => s.cwd);
  const drag = useFileOpsStore((s) => s.drag);
  const externalDrop = useFileOpsStore((s) => s.externalDrop);

  useExternalDrop();

  useEffect(() => {
    void useJournalStore.getState().refresh();
    if (!useExplorerStore.getState().cwd) void useExplorerStore.getState().openInitial();
    return () => useFileOpsStore.getState().resetTransient();
  }, []);

  // Refresh when the watched (current) directory changes on disk.
  useEffect(() => {
    const unlisten = onDirChanged((dir) => {
      const s = useExplorerStore.getState();
      if (s.view === "dir" && s.cwd && pathKey(s.cwd) === pathKey(dir)) void s.reload(true);
    });
    return () => void unlisten.then((f) => f());
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ops = useFileOpsStore.getState();
      if (
        useAppStore.getState().page !== "explorer" ||
        e.defaultPrevented ||
        e.isComposing ||
        isTypingTarget(e.target) ||
        ops.newEntry !== null ||
        ops.conflict !== null ||
        ops.menu !== null ||
        ops.renaming !== null ||
        ops.drag !== null ||
        document.querySelector('[role="dialog"], [role="menu"]') !== null
      ) {
        return;
      }
      if (handleKey(e)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <ExplorerHeader />
      <PaneGroup>
        <Pane id="sidebar" defaultSize={220} minSize={180} maxSize={360} fixed>
          <Sidebar />
        </Pane>
        <PaneHandle />
        <Pane id="files" minSize={280}>
          <div className="relative flex h-full flex-col bg-canvas">
            <WatchNotice />
            <div
              className="min-h-0 flex-1"
              onContextMenu={(e) => {
                const s = useExplorerStore.getState();
                if (s.view !== "dir" || !s.cwd || s.error || s.loading) return;
                e.preventDefault();
                s.clearSelection();
                const ops = useFileOpsStore.getState();
                ops.cancelRename();
                ops.openMenu({ x: e.clientX, y: e.clientY, target: "empty" });
              }}
            >
              {view === "trash" ? <TrashView /> : <Listing key={cwd ? pathKey(cwd) : ""} />}
            </div>
            {view === "dir" && <FloatingSearch />}
            {view === "dir" && cwd && externalDrop && (
              <DropOverlay
                icon={<FolderInput size={18} />}
                label={
                  <span className="tabular-nums">
                    Copy {externalDrop.count.toLocaleString()} {externalDrop.count === 1 ? "item" : "items"} to{" "}
                    <strong className="font-medium text-fg">{externalDrop.target?.label ?? displayName(cwd)}</strong>
                  </span>
                }
              />
            )}
          </div>
        </Pane>
        {view === "dir" && (
          <>
            <PaneHandle />
            <Pane id="preview" defaultSize={320} minSize={240} maxSize={600} fixed>
              <PreviewPane />
            </Pane>
          </>
        )}
      </PaneGroup>

      {drag && drag.entries[0] && (
        <DragGhost
          x={drag.x}
          y={drag.y}
          icon={
            drag.entries.length === 1 ? (
              <FileIcon entry={drag.entries[0]} size={15} />
            ) : (
              <Files size={15} className="text-accent" />
            )
          }
          label={drag.entries.length === 1 ? drag.entries[0].name : `${drag.entries.length.toLocaleString()} items`}
          badge={drag.copy ? "Copy" : undefined}
        />
      )}

      <ExplorerContextMenu />
      <NewEntryDialog />
      <ConflictDialog />
    </div>
  );
}

function Listing() {
  const viewMode = useExplorerStore((s) => s.viewMode);
  const error = useExplorerStore((s) => s.error);
  const loading = useExplorerStore((s) => s.loading);
  const count = useExplorerStore((s) => s.visible.length);
  const query = useExplorerStore((s) => s.query);
  const hiddenCount = useExplorerStore((s) => s.hiddenCount);
  const showHidden = useExplorerStore((s) => s.showHidden);
  const toggleHidden = useExplorerStore((s) => s.toggleHidden);

  if (error) {
    const hint =
      error.code === "permission_denied"
        ? "You don't have permission to open this folder."
        : error.code === "not_found"
          ? "This folder no longer exists."
          : error.message;
    return (
      <EmptyState
        icon={<AlertTriangle size={28} className="text-danger" />}
        title={hint}
        description={error.path && <code className="block font-mono text-[11px] break-all text-fg-muted select-text">{error.path}</code>}
      />
    );
  }
  if (count === 0) {
    if (loading) return <EmptyState icon={<Loader size={22} className="animate-spin" />} title="Loading…" />;
    return (
      <EmptyState
        icon={<FolderOpen size={30} strokeWidth={1.5} />}
        title={query ? "No matching items" : "This folder is empty"}
        action={
          !query &&
          !showHidden &&
          hiddenCount > 0 && (
            <button type="button" onClick={toggleHidden} className="text-[length:var(--font-size-small)] text-accent-strong hover:underline">
              Show {hiddenCount} hidden item{hiddenCount === 1 ? "" : "s"}
            </button>
          )
        }
      />
    );
  }
  return viewMode === "grid" ? <FileGrid /> : <FileTable />;
}

function WatchNotice() {
  const notice = useExplorerStore((s) => s.watchNotice);
  if (!notice) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-line bg-panel px-3 py-1.5 text-[length:var(--font-size-small)] text-fg-secondary">
      <RefreshCwOff size={13} className="shrink-0" />
      {notice}
    </div>
  );
}

/** Returns true if the key was handled. */
function handleKey(e: KeyboardEvent): boolean {
  const s = useExplorerStore.getState();
  const ops = useFileOpsStore.getState();
  const cmd = commandFor(e);

  if (s.view === "trash") {
    if (cmd === "back") s.goBack();
    else if (cmd === "reload") void s.reload();
    else if (cmd === "undo") void ops.undo();
    else return false;
    return true;
  }

  switch (cmd) {
    case "back":
      s.goBack();
      return true;
    case "forward":
      s.goForward();
      return true;
    case "parent":
      s.goParent();
      return true;
    case "toggleHidden":
      s.toggleHidden();
      return true;
    case "search":
      s.openSearch();
      return true;
    case "reload":
      void s.reload();
      return true;
    case "trash":
      void s.moveSelectionToTrash();
      return true;
    case "selectAll":
      s.selectAll();
      return true;
    case "viewList":
      s.setViewMode("list");
      return true;
    case "viewGrid":
      s.setViewMode("grid");
      return true;
    case "open":
      s.activateFocused();
      return true;
    case "rename":
      ops.startRename();
      return true;
    case "newFolder":
      ops.openNewEntry("dir");
      return true;
    case "undo":
      void ops.undo();
      return true;
    case "copy":
      // [R2-I-1] Yield to native browser copy whenever text is selected (e.g. PreviewPane / CodeViewer).
      if (window.getSelection()?.toString()) return false;
      ops.copySelection();
      return true;
    case "cut":
      ops.cutSelection();
      return true;
    case "paste":
      void ops.paste();
      return true;
    case null:
      break;
  }

  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const step = s.viewMode === "grid" ? s.gridColumns : 1;
  switch (e.key) {
    case "ArrowDown":
      s.moveFocus(step, e.shiftKey);
      return true;
    case "ArrowUp":
      s.moveFocus(-step, e.shiftKey);
      return true;
    case "ArrowRight":
      if (s.viewMode !== "grid") return false;
      s.moveFocus(1, e.shiftKey);
      return true;
    case "ArrowLeft":
      if (s.viewMode !== "grid") return false;
      s.moveFocus(-1, e.shiftKey);
      return true;
    case "Home":
      s.focusEdge("start", e.shiftKey);
      return true;
    case "End":
      s.focusEdge("end", e.shiftKey);
      return true;
    case "PageDown":
      s.moveFocus(step * 20, e.shiftKey);
      return true;
    case "PageUp":
      s.moveFocus(-step * 20, e.shiftKey);
      return true;
    case "Escape":
      if (s.searchOpen) s.closeSearch();
      else s.clearSelection();
      return true;
  }
  return false;
}
