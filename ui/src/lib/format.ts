const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

/** Human-readable size using 1024 steps (matches the old GPUI footer). */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const v = bytes / 1024 ** i;
  return `${i === 0 ? v : v.toFixed(v < 10 ? 1 : 0)} ${UNITS[i]}`;
}

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const relFmt = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/**
 * Calendar-correct date formatting. Replaces the GPUI `format_date`, which
 * assumed 30-day months and 365-day years and drifted.
 */
export function formatDate(ms: number | null, now = Date.now()): string {
  if (ms == null) return "—";
  const diffSec = Math.round((ms - now) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 60) return relFmt.format(diffSec, "second");
  if (abs < 3600) return relFmt.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return relFmt.format(Math.round(diffSec / 3600), "hour");
  return dateFmt.format(new Date(ms));
}

/** Shortens a path for the status bar, keeping the first and last segments. */
export function truncatePath(path: string, maxLen = 40): string {
  if (path.length <= maxLen) return path;
  const sep = path.includes("\\") ? "\\" : "/";
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 1) return `…${path.slice(-maxLen)}`;
  const prefix = path.startsWith("\\\\") ? "\\\\" : path.startsWith("/") ? "/" : "";
  const head = `${prefix}${parts[0]}`;
  return `${head}${sep}…${sep}${parts[parts.length - 1]}`;
}
