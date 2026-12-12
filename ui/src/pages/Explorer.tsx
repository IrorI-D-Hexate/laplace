import { AlertTriangle, FolderOpen, Loader, RefreshCwOff } from "lucide-react";
import { useEffect } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { ExplorerHeader } from "../components/explorer/ExplorerHeader";
import { FileGrid } from "../components/explorer/FileGrid";
import { FileTable } from "../components/explorer/FileTable";
import { FloatingSearch } from "../components/explorer/FloatingSearch";
import { PreviewPane } from "../components/explorer/PreviewPane";
import { Sidebar } from "../components/explorer/Sidebar";
import { TrashView } from "../components/explorer/TrashView";
import { pathKey } from "../lib/entries";
import { onDirChanged } from "../lib/ipc";
import { commandFor, isTypingTarget } from "../lib/keymap";
import { useExplorerStore } from "../stores/explorer";

export function ExplorerPage() {
  const view = useExplorerStore((s) => s.view);
  const cwd = useExplorerStore((s) => s.cwd);

  useEffect(() => {
    if (!useExplorerStore.getState().cwd) void useExplorerStore.getState().openInitial();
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
      if (isTypingTarget(e.target) || e.defaultPrevented) return;
      if (handleKey(e)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <ExplorerHeader />
      <Group orientation="horizontal" className="min-h-0 flex-1">
        <Panel id="sidebar" defaultSize={220} minSize={180} maxSize={360} groupResizeBehavior="preserve-pixel-size">
          <Sidebar />
        </Panel>
        <ResizeHandle />
        <Panel id="files" minSize={280}>
          <div className="relative flex h-full flex-col bg-bg">
            <WatchNotice />
            <div className="min-h-0 flex-1">{view === "trash" ? <TrashView /> : <Listing key={cwd ? pathKey(cwd) : ""} />}</div>
            {view === "dir" && <FloatingSearch />}
          </div>
        </Panel>
        {view === "dir" && (
          <>
            <ResizeHandle />
            <Panel id="preview" defaultSize={320} minSize={240} maxSize={600} groupResizeBehavior="preserve-pixel-size">
              <div className="h-full border-l border-border">
                <PreviewPane />
              </div>
            </Panel>
          </>
        )}
      </Group>
    </div>
  );
}

function ResizeHandle() {
  return <Separator className="w-px bg-border outline-none transition-colors hover:bg-accent data-[separator=active]:bg-accent" />;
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
      <Centered icon={<AlertTriangle size={28} className="text-danger" />}>
        <p>{hint}</p>
        {error.path && <code className="mt-1 block text-xs break-all text-muted">{error.path}</code>}
      </Centered>
    );
  }
  if (count === 0) {
    if (loading) return <Centered icon={<Loader size={22} className="animate-spin text-muted" />}>Loading…</Centered>;
    return (
      <Centered icon={<FolderOpen size={30} strokeWidth={1.5} className="text-muted" />}>
        <p>{query ? "No matching items" : "This folder is empty"}</p>
        {!query && !showHidden && hiddenCount > 0 && (
          <button type="button" onClick={toggleHidden} className="mt-1 text-xs text-accent-strong hover:underline">
            Show {hiddenCount} hidden item{hiddenCount === 1 ? "" : "s"}
          </button>
        )}
      </Centered>
    );
  }
  return viewMode === "grid" ? <FileGrid /> : <FileTable />;
}

function WatchNotice() {
  const notice = useExplorerStore((s) => s.watchNotice);
  if (!notice) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border bg-bg-secondary px-3 py-1.5 text-xs text-fg-secondary">
      <RefreshCwOff size={13} className="shrink-0" />
      {notice}
    </div>
  );
}

function Centered({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-fg-secondary">
      {icon}
      <div>{children}</div>
    </div>
  );
}

/** Returns true if the key was handled. */
function handleKey(e: KeyboardEvent): boolean {
  const s = useExplorerStore.getState();
  const cmd = commandFor(e);

  if (s.view === "trash") {
    if (cmd === "back") s.goBack();
    else if (cmd === "reload") void s.reload();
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
