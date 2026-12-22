/**
 * Typed wrappers around Laplace's Tauri commands (src-tauri/src/commands).
 * Types mirror the serde output of laplace-core.
 */
import { Channel, convertFileSrc, invoke as tauriInvoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

// ---- Paths --------------------------------------------------------------

/**
 * A path as exchanged with the backend. `rawPathB64` carries the exact bytes
 * when the path is not valid UTF-8 (possible on Linux); always send the whole
 * object back, never just `path`.
 */
export interface PathRef {
  path: string;
  rawPathB64?: string;
}

export const pathRef = (p: { path: string; rawPathB64?: string }): PathRef =>
  p.rawPathB64 ? { path: p.path, rawPathB64: p.rawPathB64 } : { path: p.path };

// ---- Models -------------------------------------------------------------

export type FileKind = "dir" | "file" | "symlink" | "fifo" | "device" | "socket" | "other";

export interface FileEntry extends PathRef {
  name: string;
  kind: FileKind;
  targetKind: FileKind | null;
  isBrokenLink: boolean;
  linkTarget: string | null;
  isHidden: boolean;
  readonly: boolean;
  mode: number | null;
  size: number;
  /** Milliseconds since the Unix epoch. */
  modified: number | null;
  extension: string | null;
}

export const isDirLike = (e: FileEntry) => e.kind === "dir" || e.targetKind === "dir";

export type SortKey = "name" | "size" | "modified" | "kind";

export interface ListOptions {
  showHidden?: boolean;
  sortKey?: SortKey;
  sortAsc?: boolean;
  offset?: number;
  limit?: number | null;
}

export interface Crumb {
  name: string;
  dir: PathRef;
}

export interface ListResult {
  dir: PathRef;
  parent: PathRef | null;
  breadcrumbs: Crumb[];
  entries: FileEntry[];
  total: number;
  hiddenCount: number;
  nextOffset: number | null;
}

export type PreviewContent =
  | { type: "text"; text: string; truncated: boolean; lossy: boolean }
  | { type: "image"; mime: string }
  | { type: "binary" }
  | { type: "directory"; childCount: number | null }
  | { type: "empty" }
  | { type: "unavailable"; reason: string };

export interface Preview {
  entry: FileEntry;
  content: PreviewContent;
}

export type PlaceKind =
  | "home"
  | "desktop"
  | "documents"
  | "downloads"
  | "pictures"
  | "music"
  | "videos"
  | "root"
  | "volume"
  | "network";

export interface Place extends PathRef {
  kind: PlaceKind;
  label: string;
}

export interface SidebarPlaces {
  user: Place[];
  volumes: Place[];
}

export interface TrashEntry {
  id: PathRef;
  name: string;
  originalPath: PathRef;
  deletedAt: number | null;
}

// ---- File operations (laplace_core::services::fs::ops) -------------------

export type TransferMode = "copy" | "move";

/** `abort` fails with `already_exists` on any conflict, before writing. */
export type ConflictPolicy = "abort" | "overwrite" | "skip" | "keep_both";

export interface TransferProgress {
  jobId: number;
  currentName: string;
  filesDone: number;
  filesTotal: number;
  bytesDone: number;
  bytesTotal: number;
  finished: boolean;
}

export type PlannedAction = "transfer" | "overwrite" | "skip_conflict" | "skip_same_location" | "skip_special";

export interface PlannedItemReport {
  src: PathRef;
  /** Destination actually used (differs from the requested one with `keep_both`). */
  dst: PathRef;
  action: PlannedAction;
  renamed: boolean;
  files: number;
  bytes: number;
}

export interface TransferPlanReport {
  mode: TransferMode;
  policy: ConflictPolicy;
  items: PlannedItemReport[];
  /** Requested destinations that already exist (or collide within the batch). */
  conflicts: PathRef[];
  filesTotal: number;
  bytesTotal: number;
}

// ---- Journal (laplace_core::services::journal) ---------------------------

export type ActorKind = "user" | "agent";

export type ReversibleOpSummary =
  | { kind: "created"; path: PathRef }
  | { kind: "moved"; from: PathRef; to: PathRef }
  | { kind: "trashed"; original: PathRef };

export interface JournalEntrySummary {
  id: number;
  /** Milliseconds since the Unix epoch. */
  timestampMs: number;
  actor: ActorKind;
  summary: string;
  ops: ReversibleOpSummary[];
  undone: boolean;
}

// ---- Errors -------------------------------------------------------------

export type ErrorCode =
  | "not_found"
  | "permission_denied"
  | "not_a_directory"
  | "invalid_path"
  | "unsupported"
  | "watch_limit"
  | "watch_error"
  | "trash_error"
  | "not_implemented"
  | "already_exists"
  | "invalid_name"
  | "cancelled"
  | "undo_unavailable"
  | "io_error"
  | "other"
  | "ipc_unavailable";

export class LaplaceError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly path: string | null = null,
  ) {
    super(message);
    this.name = "LaplaceError";
  }
}

function toLaplaceError(e: unknown): LaplaceError {
  if (e instanceof LaplaceError) return e;
  if (e && typeof e === "object" && "code" in e && "message" in e) {
    const o = e as { code: ErrorCode; message: string; path?: string | null };
    return new LaplaceError(o.code, o.message, o.path ?? null);
  }
  return new LaplaceError("other", String(e));
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) {
    throw new LaplaceError("ipc_unavailable", "Not running inside the Laplace app (Tauri).");
  }
  try {
    return await tauriInvoke<T>(cmd, args);
  } catch (e) {
    throw toLaplaceError(e);
  }
}

// ---- Commands -----------------------------------------------------------

export const api = {
  launchDir: () => invoke<PathRef | null>("app_get_launch_dir"),

  listDir: (path: PathRef, options: ListOptions = {}) =>
    invoke<ListResult>("fs_list_dir", { path: pathRef(path), options }),

  readPreview: (path: PathRef, maxBytes?: number) =>
    invoke<Preview>("fs_read_preview", { path: pathRef(path), maxBytes }),

  sidebarPlaces: () => invoke<SidebarPlaces>("fs_get_sidebar_places"),

  watchDir: (path: PathRef) => invoke<void>("fs_watch_dir", { path: pathRef(path) }),
  unwatchDir: () => invoke<void>("fs_unwatch_dir"),

  trashItems: (paths: PathRef[]) => invoke<void>("fs_trash_items", { paths: paths.map(pathRef) }),
  listTrash: () => invoke<TrashEntry[]>("fs_list_trash"),
  restoreTrash: (ids: PathRef[]) => invoke<void>("fs_restore_trash", { ids }),
  purgeTrash: (ids: PathRef[]) => invoke<void>("fs_purge_trash", { ids }),

  openDefault: (path: PathRef) => invoke<void>("fs_open_default", { path: pathRef(path) }),

  // File operations. Child paths are always built in Rust from `parent` + `name`.
  createDir: (parent: PathRef, name: string) =>
    invoke<FileEntry>("fs_create_dir", { parent: pathRef(parent), name }),
  createFile: (parent: PathRef, name: string) =>
    invoke<FileEntry>("fs_create_file", { parent: pathRef(parent), name }),
  rename: (target: PathRef, newName: string) =>
    invoke<FileEntry>("fs_rename", { target: pathRef(target), newName }),

  /** Side-effect-free dry run (conflict list, resolved destinations, totals). */
  planTransfer: (sources: PathRef[], destDir: PathRef, mode: TransferMode, conflict: ConflictPolicy) =>
    invoke<TransferPlanReport>("fs_plan_transfer", {
      sources: sources.map(pathRef),
      destDir: pathRef(destDir),
      mode,
      conflict,
    }),

  /**
   * Copies / moves `sources` into `destDir`; resolves with the job id when the
   * job is done. The first progress message (sent before any I/O) carries the
   * `jobId`, so `cancelTransfer` can be called while this is still pending.
   * The last message has `finished: true`.
   */
  transferItems: (
    sources: PathRef[],
    destDir: PathRef,
    mode: TransferMode,
    conflict: ConflictPolicy,
    onProgress?: (p: TransferProgress) => void,
  ): Promise<number> => {
    if (!isTauri()) {
      return Promise.reject(new LaplaceError("ipc_unavailable", "Not running inside the Laplace app (Tauri)."));
    }
    const channel = new Channel<TransferProgress>();
    if (onProgress) channel.onmessage = onProgress;
    return invoke<number>("fs_transfer_items", {
      sources: sources.map(pathRef),
      destDir: pathRef(destDir),
      mode,
      conflict,
      onProgress: channel,
    });
  },
  /** Idempotent: unknown or finished job ids are ignored. */
  cancelTransfer: (jobId: number) => invoke<void>("fs_cancel_transfer", { jobId }),

  undoLast: () => invoke<JournalEntrySummary>("fs_undo_last"),
  undoEntry: (entryId: number) => invoke<JournalEntrySummary>("fs_undo_entry", { entryId }),
  /** Newest first; `limit` is clamped to the journal capacity (200). */
  listJournal: (limit = 50) => invoke<JournalEntrySummary[]>("fs_list_journal", { limit }),
};

/** True if `e` is a Laplace error with the given code. */
export const isErrorCode = (e: unknown, code: ErrorCode): e is LaplaceError =>
  e instanceof LaplaceError && e.code === code;

// ---- Events -------------------------------------------------------------

export const DIR_CHANGED_EVENT = "fs://dir-changed";

export function onDirChanged(cb: (dir: PathRef) => void): Promise<UnlistenFn> {
  if (!isTauri()) return Promise.resolve(() => {});
  return listen<PathRef>(DIR_CHANGED_EVENT, (e) => cb(e.payload));
}

// ---- Image previews -----------------------------------------------------

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** URL for the `preview://` scheme (serves image files only). */
export function previewUrl(p: PathRef): string {
  const bytes = p.rawPathB64
    ? Uint8Array.from(atob(p.rawPathB64), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(p.path);
  return convertFileSrc(bytesToBase64Url(bytes), "preview");
}
