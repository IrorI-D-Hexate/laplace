import { create } from "zustand";
import { pathKey } from "../lib/entries";
import {
  api,
  LaplaceError,
  type ConflictPolicy,
  type ErrorCode,
  type FileEntry,
  type PathRef,
  type TransferProgress,
} from "../lib/ipc";
import { useExplorerStore } from "./explorer";
import { useJournalStore } from "./journal";

export type ClipboardMode = "copy" | "cut";

export interface ClipboardContent {
  mode: ClipboardMode;
  entries: FileEntry[];
}

interface ClipboardState {
  /** What was copied / cut, or `null` when the clipboard is empty. */
  content: ClipboardContent | null;
  /** True while a paste is running (set synchronously when it starts). */
  pasting: boolean;
  /** Progress of the running paste, `null` when idle. Carries the `jobId`. */
  activeTransfer: TransferProgress | null;

  copy: (entries: FileEntry[]) => void;
  cut: (entries: FileEntry[]) => void;
  clear: () => void;
  /** Drops entries that no longer exist at their path (e.g. after trashing them). */
  prune: (paths: PathRef[]) => void;
  /** True if `entry` is in the clipboard in cut mode (render with `opacity-50`). */
  isCut: (entry: PathRef) => boolean;

  /**
   * Pastes into `destDir`: copy → `copy`, cut → `move`. Uses
   * `conflict: "abort"` by default and **rethrows** errors, so the caller can
   * catch `already_exists` (see `isErrorCode`), show the conflict dialog and
   * call `paste` again with the chosen policy.
   *
   * - Only one paste runs at a time: while one is in flight, further calls
   *   resolve with `null` without doing anything.
   * - A cut clipboard is cleared after a successful move, and also after a
   *   cancelled / failed move that may have moved some items. It is kept
   *   only when nothing was written (conflict with `abort`, invalid
   *   destination, IPC unavailable), so the paste can be retried.
   *
   * Resolves with the job id, or `null` if the clipboard is empty or a paste
   * is already running.
   */
  paste: (destDir: PathRef, conflict?: ConflictPolicy) => Promise<number | null>;
  /**
   * Cancels the running paste. If its job id is not known yet (the first
   * progress message has not arrived), the cancel is sent as soon as it is.
   */
  cancelActive: () => Promise<void>;
}

/** The paste in flight; callbacks from any other (stale) paste are ignored. */
interface InFlight {
  token: number;
  jobId: number | null;
  cancelRequested: boolean;
}

let inFlight: InFlight | null = null;
let nextToken = 1;

/**
 * Error codes after which a move is known not to have written anything:
 * planning / validation failures that happen before any I/O.
 */
const NOTHING_WRITTEN: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "already_exists",
  "invalid_path",
  "invalid_name",
  "not_a_directory",
  "ipc_unavailable",
]);

function nothingWritten(e: unknown, destDir: PathRef): boolean {
  if (!(e instanceof LaplaceError)) return false;
  if (NOTHING_WRITTEN.has(e.code)) return true;
  // A missing destination folder fails planning; a source that vanished
  // mid-job does not prove that nothing was moved.
  return e.code === "not_found" && e.path === destDir.path;
}

export const useClipboardStore = create<ClipboardState>((set, get) => ({
  content: null,
  pasting: false,
  activeTransfer: null,

  copy: (entries) => set({ content: entries.length ? { mode: "copy", entries: [...entries] } : null }),
  cut: (entries) => set({ content: entries.length ? { mode: "cut", entries: [...entries] } : null }),
  clear: () => set({ content: null }),

  prune: (paths) => {
    const c = get().content;
    if (!c || !paths.length) return;
    const gone = new Set(paths.map(pathKey));
    const entries = c.entries.filter((e) => !gone.has(pathKey(e)));
    if (entries.length !== c.entries.length) set({ content: entries.length ? { ...c, entries } : null });
  },

  isCut: (entry) => {
    const c = get().content;
    if (c?.mode !== "cut") return false;
    const key = pathKey(entry);
    return c.entries.some((e) => pathKey(e) === key);
  },

  paste: async (destDir, conflict = "abort") => {
    const content = get().content;
    if (!content || inFlight) return null;
    // Claim the slot synchronously, before any await.
    const job: InFlight = { token: nextToken++, jobId: null, cancelRequested: false };
    inFlight = job;
    set({ pasting: true, activeTransfer: null });

    const mode = content.mode === "cut" ? "move" : "copy";
    const clearIfUnchanged = () => {
      if (get().content === content) set({ content: null });
    };
    try {
      const jobId = await api.transferItems(content.entries, destDir, mode, conflict, (p) => {
        if (inFlight !== job) return; // stale job
        if (job.jobId === null) {
          job.jobId = p.jobId;
          if (job.cancelRequested) void api.cancelTransfer(p.jobId).catch(() => {});
        }
        set({ activeTransfer: p.finished ? null : p });
      });
      if (mode === "move") clearIfUnchanged();
      return jobId;
    } catch (e) {
      // Some items may already have moved: the clipboard would point at
      // paths that no longer exist.
      if (mode === "move" && !nothingWritten(e, destDir)) clearIfUnchanged();
      throw e;
    } finally {
      if (inFlight === job) {
        inFlight = null;
        set({ pasting: false, activeTransfer: null });
      }
      // Partial / cancelled transfers are journaled too.
      await useJournalStore.getState().refresh();
      await useExplorerStore.getState().reload(true);
    }
  },

  cancelActive: async () => {
    const job = inFlight;
    if (!job) return;
    job.cancelRequested = true;
    if (job.jobId !== null) await api.cancelTransfer(job.jobId);
  },
}));

/** Hook-friendly selector: `useIsCut(entry)` re-renders when the clipboard changes. */
export const useIsCut = (entry: PathRef) =>
  useClipboardStore((s) => s.content?.mode === "cut" && s.content.entries.some((e) => pathKey(e) === pathKey(entry)));
