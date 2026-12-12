/**
 * Typed wrappers around Laplace's Tauri commands (src-tauri/src/commands).
 * Types mirror the serde output of laplace-core.
 */
import { convertFileSrc, invoke as tauriInvoke, isTauri } from "@tauri-apps/api/core";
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
};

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
