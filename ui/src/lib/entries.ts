import { isDirLike, type FileEntry, type PathRef, type SortKey } from "./ipc";

/** Stable identity of a path; raw bytes when the display string is lossy. */
export const pathKey = (p: PathRef) => p.rawPathB64 ?? p.path;

/**
 * Case-insensitive with a case-sensitive tie-breaker, mirroring
 * `laplace_core::services::fs::listing::compare_names` so `Makefile` and
 * `makefile` (both valid on Linux) keep a stable order.
 */
export function compareNames(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

/** Directories (and links to directories) first; direction applies to the key only. */
export function sortEntries(entries: readonly FileEntry[], key: SortKey, asc: boolean): FileEntry[] {
  const dir = asc ? 1 : -1;
  return [...entries].sort((a, b) => {
    const da = isDirLike(a);
    const db = isDirLike(b);
    if (da !== db) return da ? -1 : 1;
    let ord = 0;
    switch (key) {
      case "size":
        ord = a.size - b.size;
        break;
      case "modified":
        ord = (a.modified ?? 0) - (b.modified ?? 0);
        break;
      case "kind":
        ord = (a.extension ?? "").localeCompare(b.extension ?? "");
        break;
      case "name":
        break;
    }
    if (ord === 0) ord = compareNames(a.name, b.name);
    return ord * dir;
  });
}

/**
 * NFC + lower-case. macOS stores names in NFD (か + ゛) while Linux input is
 * NFC (が); without normalization they never match.
 */
export const normalizeForSearch = (s: string) => s.normalize("NFC").toLowerCase();

export function filterEntries(entries: readonly FileEntry[], query: string): FileEntry[] {
  const q = normalizeForSearch(query.trim());
  if (!q) return entries as FileEntry[];
  return entries.filter((e) => normalizeForSearch(e.name).includes(q));
}

/** Human label for the "Kind" column. */
export function kindLabel(e: FileEntry): string {
  if (e.isBrokenLink) return "Broken link";
  if (isDirLike(e)) return e.kind === "symlink" ? "Folder link" : "Folder";
  switch (e.kind) {
    case "fifo":
      return "Named pipe";
    case "device":
      return "Device";
    case "socket":
      return "Socket";
    case "other":
      return "Special";
    default:
      return e.extension ? `${e.extension.toUpperCase()} file` : "File";
  }
}

/**
 * Selection for renaming `name`: the stem before the last "." for files
 * (`report.final.pdf` → `report.final`), everything for folders and for
 * names whose only dot is the leading one (`.bashrc`).
 */
export function stemRange(name: string, isDir: boolean): [number, number] {
  const dot = name.lastIndexOf(".");
  return !isDir && dot > 0 ? [0, dot] : [0, name.length];
}

/**
 * First free name of the form `base`, `stem (1).ext`, `stem (2).ext`, … among
 * `taken` (names in one folder). Only used for the default name in the
 * "New folder / New file" dialog; the backend still rejects collisions.
 */
export function uniqueName(base: string, taken: Iterable<string>, isDir: boolean): string {
  const names = new Set([...taken].map((n) => n.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  const [, dot] = stemRange(base, isDir);
  const stem = base.slice(0, dot);
  const ext = base.slice(dot);
  for (let i = 1; ; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!names.has(candidate.toLowerCase())) return candidate;
  }
}

/** Last component of a path, for labels only (never to build paths). */
export const displayName = (p: PathRef) => p.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p.path;

/** `rwxr-xr-x` from Unix mode bits. */
export function formatMode(mode: number | null): string | null {
  if (mode == null) return null;
  const chars = "rwxrwxrwx";
  let out = "";
  for (let i = 0; i < 9; i++) out += mode & (1 << (8 - i)) ? chars[i] : "-";
  return out;
}

let canvas: HTMLCanvasElement | null = null;
const widthCache = new Map<string, string>();

function measure(text: string, font: string): number {
  canvas ??= document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return text.length * 7;
  ctx.font = font;
  return ctx.measureText(text).width;
}

/**
 * Middle truncation that keeps the extension visible
 * (`very-long-file-name.tar.gz` → `very-lo….tar.gz`), sized to `maxWidth`
 * pixels in `font`. Ported from the GPUI `truncate_middle`.
 */
export function truncateMiddle(name: string, maxWidth: number, font = "13px sans-serif"): string {
  if (maxWidth <= 0) return "";
  const cacheKey = `${font}|${maxWidth}|${name}`;
  const cached = widthCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let result = name;
  if (measure(name, font) > maxWidth) {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
    const stem = ext ? name.slice(0, dot) : name;
    // Binary search the longest prefix + "…" + tail that fits.
    const tail = ext || stem.slice(-Math.min(4, Math.floor(stem.length / 3)));
    const head = ext ? stem : stem.slice(0, stem.length - tail.length);
    let lo = 0;
    let hi = head.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (measure(`${head.slice(0, mid)}…${tail}`, font) <= maxWidth) lo = mid;
      else hi = mid - 1;
    }
    result = lo > 0 ? `${head.slice(0, lo)}…${tail}` : `…${tail}`;
  }
  if (widthCache.size > 5000) widthCache.clear();
  widthCache.set(cacheKey, result);
  return result;
}
