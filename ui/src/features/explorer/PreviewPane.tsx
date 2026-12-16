import { AlertTriangle, ExternalLink, FileQuestion, Info, Loader, MousePointerClick } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "../../components/ui/Badge";
import { IconButton } from "../../components/ui/Button";
import { CodeViewer } from "../../components/ui/CodeViewer";
import { EmptyState } from "../../components/ui/EmptyState";
import { PropertyList, type Property } from "../../components/ui/PropertyList";
import { formatMode, kindLabel, pathKey } from "../../lib/entries";
import { formatDate, formatSize } from "../../lib/format";
import { api, isDirLike, previewUrl, type FileEntry, type Preview } from "../../lib/ipc";
import { useExplorerStore } from "../../stores/explorer";
import { toast } from "../../stores/toast";
import { FileIcon } from "./FileIcon";

const DEBOUNCE_MS = 120;
const MAX_PREVIEW_BYTES = 256 * 1024;

type State =
  | { status: "idle" }
  | { status: "loading"; entry: FileEntry }
  | { status: "ready"; preview: Preview }
  | { status: "error"; entry: FileEntry; message: string };

/** Observatory Inspector: preview and metadata of the single selected entry. */
export function PreviewPane() {
  const visible = useExplorerStore((s) => s.visible);
  const selected = useExplorerStore((s) => s.selected);
  const focus = useExplorerStore((s) => s.focus);

  const target: FileEntry | null =
    selected.size === 1
      ? ((focus != null && visible[focus] && selected.has(pathKey(visible[focus]!)) ? visible[focus] : null) ??
        visible.find((e) => selected.has(pathKey(e))) ??
        null)
      : null;
  const targetKey = target ? `${pathKey(target)}|${target.modified}|${target.size}` : null;

  const [state, setState] = useState<State>({ status: "idle" });

  useEffect(() => {
    if (!target) {
      setState({ status: "idle" });
      return;
    }
    let cancelled = false;
    setState({ status: "loading", entry: target });
    const timer = window.setTimeout(() => {
      api.readPreview(target, MAX_PREVIEW_BYTES).then(
        (preview) => !cancelled && setState({ status: "ready", preview }),
        (e: Error) => !cancelled && setState({ status: "error", entry: target, message: e.message }),
      );
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // `targetKey` captures the identity and freshness of `target`.
  }, [targetKey]);

  if (selected.size > 1) {
    return (
      <Shell>
        <EmptyState icon={<Info size={28} strokeWidth={1.5} />} title={`${selected.size.toLocaleString()} items selected`} />
      </Shell>
    );
  }
  if (state.status === "idle") {
    return (
      <Shell>
        <EmptyState icon={<MousePointerClick size={28} strokeWidth={1.5} />} title="Nothing selected" description="Select a file to inspect it here." />
      </Shell>
    );
  }

  const entry = state.status === "ready" ? state.preview.entry : state.entry;
  return (
    <Shell>
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3">
        <FileIcon entry={entry} size={32} />
        <div className="min-w-0 flex-1">
          <p className="font-medium leading-snug break-all text-fg select-text">{entry.name}</p>
          <p className="text-[length:var(--font-size-small)] text-fg-secondary">{kindLabel(entry)}</p>
        </div>
        {!isDirLike(entry) && !entry.isBrokenLink && (
          <IconButton label="Open with default application" onClick={() => api.openDefault(entry).catch((e: Error) => toast.error(e.message))}>
            <ExternalLink size={15} />
          </IconButton>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {state.status === "loading" && <EmptyState icon={<Loader size={20} className="animate-spin" />} title="Loading preview…" />}
        {state.status === "error" && <EmptyState icon={<AlertTriangle size={24} className="text-danger" />} title={state.message} />}
        {state.status === "ready" && <Content preview={state.preview} />}
      </div>

      <PropertyList items={metadata(entry)} className="shrink-0 border-t border-line px-4 py-3" />
    </Shell>
  );
}

function Content({ preview }: { preview: Preview }) {
  const c = preview.content;
  switch (c.type) {
    case "text":
      return (
        <div className="flex min-h-full flex-col">
          {(c.truncated || c.lossy) && (
            <p className="shrink-0 border-b border-line bg-panel px-4 py-1.5 text-[length:var(--font-size-small)] text-fg-secondary">
              {c.truncated && "Showing the first part of the file."} {c.lossy && "Invalid UTF-8 sequences replaced."}
            </p>
          )}
          <CodeViewer text={c.text} className="flex-1" />
        </div>
      );
    case "image":
      return (
        <div className="flex h-full flex-col gap-2 p-3">
          <div className="checkerboard flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[var(--radius-control)] border border-line">
            <img
              src={previewUrl(preview.entry)}
              alt={preview.entry.name}
              className="pointer-events-none max-h-full max-w-full object-contain select-none"
            />
          </div>
          <div className="flex shrink-0 gap-1.5">
            <Badge>{formatSize(preview.entry.size)}</Badge>
            <Badge>{c.mime}</Badge>
          </div>
        </div>
      );
    case "directory":
      return (
        <EmptyState
          icon={<FileIcon entry={preview.entry} size={36} />}
          title={c.childCount == null ? "Folder" : `${c.childCount.toLocaleString()} item${c.childCount === 1 ? "" : "s"}`}
        />
      );
    case "empty":
      return <EmptyState title="Empty file" />;
    case "binary":
      return <EmptyState icon={<FileQuestion size={24} strokeWidth={1.5} />} title="Binary file" description="No preview available." />;
    case "unavailable":
      return <EmptyState icon={<Info size={24} strokeWidth={1.5} />} title="Not previewed" description={c.reason} />;
  }
}

function metadata(entry: FileEntry): Property[] {
  const rows: Property[] = [];
  if (!isDirLike(entry)) rows.push({ label: "Size", value: `${formatSize(entry.size)} (${entry.size.toLocaleString()} bytes)` });
  rows.push({ label: "Modified", value: entry.modified ? new Date(entry.modified).toLocaleString() : "—" });
  if (entry.modified) rows.push({ label: "", value: <span className="text-fg-muted">{formatDate(entry.modified)}</span> });
  const mode = formatMode(entry.mode);
  if (mode) rows.push({ label: "Permissions", value: mode, mono: true });
  if (entry.readonly) rows.push({ label: "", value: <span className="text-fg-muted">Read-only</span> });
  if (entry.linkTarget) rows.push({ label: "Link to", value: entry.linkTarget, selectable: true });
  rows.push({ label: "Path", value: entry.path, mono: true, selectable: true });
  return rows;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <aside className="flex h-full flex-col bg-panel">{children}</aside>;
}
