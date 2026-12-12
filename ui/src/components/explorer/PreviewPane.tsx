import { AlertTriangle, ExternalLink, Info, Loader } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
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

/** Preview of the single selected entry. */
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
        <Centered icon={<Info size={28} className="text-muted" />}>{selected.size} items selected</Centered>
      </Shell>
    );
  }
  if (state.status === "idle") {
    return (
      <Shell>
        <Centered icon={<Info size={28} className="text-muted" />}>Select a file to preview it</Centered>
      </Shell>
    );
  }

  const entry = state.status === "ready" ? state.preview.entry : state.entry;
  return (
    <Shell>
      <div className="flex items-center gap-3 border-b border-border p-4">
        <FileIcon entry={entry} size={36} />
        <div className="min-w-0 flex-1">
          <p className="break-all font-medium leading-snug select-text">{entry.name}</p>
          <p className="text-xs text-fg-secondary">{kindLabel(entry)}</p>
        </div>
        {!isDirLike(entry) && !entry.isBrokenLink && (
          <button
            type="button"
            title="Open with default application"
            onClick={() => api.openDefault(entry).catch((e: Error) => toast.error(e.message))}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-fg-secondary hover:bg-bg-hover"
          >
            <ExternalLink size={15} />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {state.status === "loading" && (
          <Centered icon={<Loader size={20} className="animate-spin text-muted" />}>Loading preview…</Centered>
        )}
        {state.status === "error" && (
          <Centered icon={<AlertTriangle size={24} className="text-danger" />}>{state.message}</Centered>
        )}
        {state.status === "ready" && <Content preview={state.preview} />}
      </div>

      <Metadata entry={entry} />
    </Shell>
  );
}

function Content({ preview }: { preview: Preview }) {
  const c = preview.content;
  switch (c.type) {
    case "text":
      return (
        <div>
          {(c.truncated || c.lossy) && (
            <p className="border-b border-border bg-bg-secondary px-4 py-1.5 text-xs text-fg-secondary">
              {c.truncated && "Showing the first part of the file."} {c.lossy && "Invalid UTF-8 sequences replaced."}
            </p>
          )}
          <pre className="p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words select-text">{c.text}</pre>
        </div>
      );
    case "image":
      return (
        <div className="flex h-full items-center justify-center p-4">
          <img
            src={previewUrl(preview.entry)}
            alt={preview.entry.name}
            className="max-h-full max-w-full rounded border border-border object-contain"
            draggable={false}
          />
        </div>
      );
    case "directory":
      return (
        <Centered icon={<FileIcon entry={preview.entry} size={40} />}>
          {c.childCount == null ? "Folder" : `${c.childCount} item${c.childCount === 1 ? "" : "s"}`}
        </Centered>
      );
    case "empty":
      return <Centered>Empty file</Centered>;
    case "binary":
      return <Centered>Binary file — no preview available</Centered>;
    case "unavailable":
      return (
        <Centered icon={<Info size={24} className="text-muted" />}>
          Not previewed: {c.reason}
        </Centered>
      );
  }
}

function Metadata({ entry }: { entry: FileEntry }) {
  const rows: [string, ReactNode][] = [];
  if (!isDirLike(entry)) rows.push(["Size", `${formatSize(entry.size)} (${entry.size.toLocaleString()} bytes)`]);
  rows.push(["Modified", entry.modified ? new Date(entry.modified).toLocaleString() : "—"]);
  if (entry.modified) rows.push(["", <span className="text-muted">{formatDate(entry.modified)}</span>]);
  const mode = formatMode(entry.mode);
  if (mode) rows.push(["Permissions", <code className="font-mono">{mode}</code>]);
  if (entry.readonly) rows.push(["", <span className="text-muted">Read-only</span>]);
  if (entry.linkTarget) rows.push(["Link to", <span className="break-all">{entry.linkTarget}</span>]);
  rows.push(["Path", <span className="break-all select-text">{entry.path}</span>]);

  return (
    <dl className="grid shrink-0 grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-border p-4 text-xs">
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-fg-secondary">{k}</dt>
          <dd className="min-w-0 text-fg">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="flex h-full flex-col bg-bg">{children}</div>;
}

function Centered({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-fg-secondary">
      {icon}
      <div>{children}</div>
    </div>
  );
}
