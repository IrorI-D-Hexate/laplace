import { create } from "zustand";
import { displayName, pathKey } from "../lib/entries";
import {
  api,
  isErrorCode,
  LaplaceError,
  type ConflictPolicy,
  type ErrorCode,
  type FileEntry,
  type PathRef,
  type TransferMode,
  type TransferPlanReport,
  type TransferProgress,
} from "../lib/ipc";
import { useClipboardStore } from "./clipboard";
import { useExplorerStore } from "./explorer";
import { useJournalStore } from "./journal";
import { toast } from "./toast";

/**
 * Explorer file-operation UI state: inline rename, the "New folder / New
 * file" dialog, the conflict dialog, the context menu, pointer drags,
 * external drops, and drag & drop transfers (pastes run through the
 * clipboard store). Every copy / move goes through `withConflicts`, so
 * paste, internal drop and external drop share one conflict flow.
 */

export type NewEntryKind = "dir" | "file";

export interface ConflictRequest {
  report: TransferPlanReport;
  mode: TransferMode;
  destLabel: string;
  resolve: (policy: ConflictPolicy | null) => void;
}

export interface MenuState {
  x: number;
  y: number;
  /** `entries`: on the selection. `empty`: on the folder background. */
  target: "entries" | "empty";
  /** Snapshot of targeted entries at right-click time when `target === "entries"`. */
  entries?: FileEntry[];
}

/** A resolved place a drag can drop onto. */
export interface DropTarget {
  /** Matches the `data-drop-id` of the highlighted element. */
  id: string;
  dir: PathRef;
  label: string;
}

export interface DragState {
  entries: FileEntry[];
  x: number;
  y: number;
  /** Copy modifier held (Ctrl on Linux / Windows, ⌥ on macOS). */
  copy: boolean;
  target: DropTarget | null;
}

export interface ExternalDropState {
  count: number;
  target: DropTarget | null;
}

interface FileOpsState {
  /** `pathKey` of the entry being renamed inline. */
  renaming: string | null;
  startRename: (target?: FileEntry) => void;
  cancelRename: () => void;
  /** Resolves `false` to keep the field open (Enter on an invalid name). */
  commitRename: (entry: FileEntry, name: string, reason: "enter" | "blur") => Promise<boolean>;
  /** Clears transient inline-rename, new-entry dialog, context-menu, and pending conflict states. */
  resetTransient: () => void;

  newEntry: NewEntryKind | null;
  openNewEntry: (kind: NewEntryKind) => void;
  closeNewEntry: () => void;
  /** Resolves with an error message to show in the dialog, or `null` on success. */
  createEntry: (kind: NewEntryKind, name: string) => Promise<string | null>;

  conflict: ConflictRequest | null;
  resolveConflict: (policy: ConflictPolicy | null) => void;

  menu: MenuState | null;
  openMenu: (menu: MenuState) => void;
  closeMenu: () => void;

  drag: DragState | null;
  setDrag: (drag: DragState | null) => void;
  externalDrop: ExternalDropState | null;
  setExternalDrop: (drop: ExternalDropState | null) => void;

  /** Progress of the running drag & drop transfer (pastes: see the clipboard store). */
  activeTransfer: TransferProgress | null;
  transferring: boolean;
  /** Copies / moves with the conflict dialog flow, then refreshes. */
  transfer: (sources: PathRef[], destDir: PathRef, mode: TransferMode, destLabel?: string) => Promise<void>;
  cancelTransfer: () => Promise<void>;

  copySelection: (entries?: FileEntry[]) => void;
  cutSelection: (entries?: FileEntry[]) => void;
  /** Pastes the clipboard into `destDir` (default: the current folder). */
  paste: (destDir?: PathRef, destLabel?: string) => Promise<void>;
  copyPaths: (entries: FileEntry[]) => void;
  undo: () => Promise<void>;
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

interface Job {
  jobId: number | null;
  cancelRequested: boolean;
}
let job: Job | null = null;
let transferBusy = false;
let transientEpoch = 0;
let dragCancelHook: (() => void) | null = null;

/** Registers a callback invoked by `resetTransient` to abort any active pointer drag. */
export function registerDragCancel(fn: (() => void) | null) {
  dragCancelHook = fn;
}

const anyTransferRunning = () =>
  transferBusy || job !== null || useClipboardStore.getState().pasting || useFileOpsStore.getState().conflict !== null;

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
  return e.code === "not_found" && e.path === destDir.path;
}

const isCwd = (dir: PathRef) => {
  const cwd = useExplorerStore.getState().cwd;
  return !!cwd && pathKey(cwd) === pathKey(dir);
};

type ConflictOutcome =
  | { ok: true; policy: ConflictPolicy; report: TransferPlanReport | null }
  | { ok: false };

export const useFileOpsStore = create<FileOpsState>((set, get) => {
  /**
   * Runs `run("abort")`; on `already_exists` shows the conflict dialog with
   * the dry-run plan and retries with the chosen policy. Errors other than a
   * cancel are toasted. Resolves with the chosen policy and plan report when
   * a transfer completed.
   */
  const withConflicts = async (
    run: (policy: ConflictPolicy) => Promise<boolean>,
    plan: () => Promise<TransferPlanReport>,
    mode: TransferMode,
    destLabel: string,
  ): Promise<ConflictOutcome> => {
    const epoch = transientEpoch;
    try {
      try {
        const ran = await run("abort");
        return ran ? { ok: true, policy: "abort", report: null } : { ok: false };
      } catch (e) {
        if (!isErrorCode(e, "already_exists")) throw e;
        if (transientEpoch !== epoch) return { ok: false };
        const report = await plan();
        if (transientEpoch !== epoch) return { ok: false };
        if (report.conflicts.length === 0) {
          const ran = await run("abort");
          return ran ? { ok: true, policy: "abort", report } : { ok: false };
        }
        const policy = await new Promise<ConflictPolicy | null>((resolve) =>
          set({ conflict: { report, mode, destLabel, resolve } }),
        );
        if (!policy || transientEpoch !== epoch) return { ok: false };
        const ran = await run(policy);
        return ran ? { ok: true, policy, report } : { ok: false };
      }
    } catch (e) {
      if (isErrorCode(e, "cancelled")) toast.info("Transfer cancelled");
      else toast.error(errorMessage(e));
      return { ok: false };
    }
  };

  const runDropTransfer = async (sources: PathRef[], destDir: PathRef, mode: TransferMode, conflict: ConflictPolicy) => {
    const mine: Job = { jobId: null, cancelRequested: false };
    job = mine;
    set({ transferring: true, activeTransfer: null });
    try {
      const jobId = await api.transferItems(sources, destDir, mode, conflict, (p) => {
        if (job !== mine) return;
        if (mine.jobId === null) {
          mine.jobId = p.jobId;
          if (mine.cancelRequested) void api.cancelTransfer(p.jobId).catch(() => {});
        }
        set({ activeTransfer: p.finished ? null : p });
      });
      if (mode === "move") useClipboardStore.getState().prune(sources);
      return jobId;
    } catch (e) {
      if (mode === "move" && !nothingWritten(e, destDir)) useClipboardStore.getState().prune(sources);
      throw e;
    } finally {
      if (job === mine) {
        job = null;
        set({ transferring: false, activeTransfer: null });
      }
      await useJournalStore.getState().refresh();
      await useExplorerStore.getState().reload(true);
    }
  };

  const doneToast = (mode: TransferMode, count: number, destDir: PathRef, destLabel: string) => {
    if (isCwd(destDir)) return; // the result is on screen
    toast.info(`${mode === "copy" ? "Copied" : "Moved"} ${plural(count, "item")} to "${destLabel}"`);
  };

  const finishToast = (
    mode: TransferMode,
    totalCount: number,
    destDir: PathRef,
    destLabel: string,
    policy: ConflictPolicy,
    report: TransferPlanReport | null,
  ) => {
    if (policy === "skip" && report) {
      const activeCount = report.items.filter((i) => i.action === "transfer" || i.action === "overwrite").length;
      if (activeCount === 0) {
        toast.info("Skipped existing items");
        return;
      }
      doneToast(mode, activeCount, destDir, destLabel);
      return;
    }
    doneToast(mode, totalCount, destDir, destLabel);
  };

  return {
    renaming: null,
    startRename: (target) => {
      const s = useExplorerStore.getState();
      if (s.view !== "dir" || s.error) return;
      const sel = s.selectedEntries();
      const entry =
        target ?? (sel.length === 1 ? sel[0] : s.focus != null && !sel.length ? s.visible[s.focus] : undefined);
      if (!entry) return;
      const idx = s.visible.findIndex((v) => pathKey(v) === pathKey(entry));
      if (idx < 0) return;
      s.focusEntry(idx);
      set({ renaming: pathKey(entry), menu: null });
    },
    cancelRename: () => set({ renaming: null }),
    resetTransient: () => {
      transientEpoch++;
      dragCancelHook?.();
      const c = get().conflict;
      set({ renaming: null, menu: null, newEntry: null, conflict: null, drag: null });
      c?.resolve(null);
    },
    commitRename: async (entry, name, reason) => {
      const entryKey = pathKey(entry);
      if (get().renaming !== entryKey) return true;
      const trimmed = name.trim();
      if (trimmed === entry.name) {
        set({ renaming: null });
        return true;
      }
      if (!trimmed) {
        if (reason === "blur") {
          set({ renaming: null });
          return true;
        }
        toast.error("Enter a name.");
        return false;
      }
      try {
        const renamed = await api.rename(entry, trimmed);
        if (get().renaming === entryKey) set({ renaming: null });
        useClipboardStore.getState().prune([entry]);
        await useJournalStore.getState().refresh();
        const exp = useExplorerStore.getState();
        const stillSolelySelected = exp.selected.size === 1 && exp.selected.has(entryKey);
        if (
          reason === "blur" &&
          (get().menu !== null || get().renaming !== null || get().newEntry !== null || !stillSolelySelected)
        ) {
          await exp.reload(true);
        } else {
          await exp.revealEntry(renamed);
        }
        return true;
      } catch (e) {
        toast.error(errorMessage(e));
        // Enter keeps the field for a correction; leaving it reverts.
        if (reason === "blur" && get().renaming === entryKey) set({ renaming: null });
        return reason === "blur";
      }
    },

    newEntry: null,
    openNewEntry: (kind) => {
      const s = useExplorerStore.getState();
      if (s.view !== "dir" || !s.cwd || s.error) return;
      set({ newEntry: kind, menu: null, renaming: null });
    },
    closeNewEntry: () => set({ newEntry: null }),
    createEntry: async (kind, name) => {
      const cwd = useExplorerStore.getState().cwd;
      const trimmed = name.trim();
      if (!cwd) return "No folder is open.";
      if (!trimmed) return "Enter a name.";
      try {
        const created = kind === "dir" ? await api.createDir(cwd, trimmed) : await api.createFile(cwd, trimmed);
        set({ newEntry: null });
        await useJournalStore.getState().refresh();
        await useExplorerStore.getState().revealEntry(created);
        return null;
      } catch (e) {
        return errorMessage(e);
      }
    },

    conflict: null,
    resolveConflict: (policy) => {
      const c = get().conflict;
      set({ conflict: null });
      c?.resolve(policy);
    },

    menu: null,
    openMenu: (menu) => set({ menu }),
    closeMenu: () => set({ menu: null }),

    drag: null,
    setDrag: (drag) => set({ drag }),
    externalDrop: null,
    setExternalDrop: (externalDrop) => set({ externalDrop }),

    activeTransfer: null,
    transferring: false,
    transfer: async (sources, destDir, mode, destLabel = displayName(destDir)) => {
      if (!sources.length) return;
      if (anyTransferRunning()) {
        toast.info("Another transfer is still running. Wait for it to finish or cancel it.");
        return;
      }
      transferBusy = true;
      try {
        const res = await withConflicts(
          async (policy) => {
            await runDropTransfer(sources, destDir, mode, policy);
            return true;
          },
          () => api.planTransfer(sources, destDir, mode, "abort"),
          mode,
          destLabel,
        );
        if (res.ok) finishToast(mode, sources.length, destDir, destLabel, res.policy, res.report);
      } finally {
        transferBusy = false;
      }
    },
    cancelTransfer: async () => {
      const mine = job;
      if (!mine) return;
      mine.cancelRequested = true;
      if (mine.jobId !== null) await api.cancelTransfer(mine.jobId).catch(() => {});
    },

    copySelection: (entries) => {
      const items = entries ?? useExplorerStore.getState().selectedEntries();
      if (items.length) useClipboardStore.getState().copy(items);
    },
    cutSelection: (entries) => {
      const items = entries ?? useExplorerStore.getState().selectedEntries();
      if (items.length) useClipboardStore.getState().cut(items);
    },
    paste: async (destDir, destLabel) => {
      const clip = useClipboardStore.getState();
      const content = clip.content;
      const exp = useExplorerStore.getState();
      if (!destDir && (exp.view !== "dir" || exp.error)) return;
      const dest = destDir ?? exp.cwd;
      if (!content || !dest) return;
      if (anyTransferRunning()) {
        toast.info("Another transfer is still running. Wait for it to finish or cancel it.");
        return;
      }
      const mode: TransferMode = content.mode === "cut" ? "move" : "copy";
      const label = destLabel ?? displayName(dest);
      transferBusy = true;
      try {
        const res = await withConflicts(
          async (policy) => {
            if (useClipboardStore.getState().content !== content) {
              toast.info("Clipboard changed; paste cancelled");
              return false;
            }
            const jobId = await useClipboardStore.getState().paste(dest, policy);
            return jobId !== null;
          },
          () => api.planTransfer(content.entries, dest, mode, "abort"),
          mode,
          label,
        );
        if (res.ok) finishToast(mode, content.entries.length, dest, label, res.policy, res.report);
      } finally {
        transferBusy = false;
      }
    },
    copyPaths: (entries) => {
      if (!entries.length) return;
      // One path per line; display strings (lossless round-trips stay in PathRef).
      navigator.clipboard.writeText(entries.map((e) => e.path).join("\n")).then(
        () => toast.info(entries.length === 1 ? "Copied path" : `Copied ${plural(entries.length, "path")}`),
        (e: unknown) => toast.error(`Could not copy the path: ${errorMessage(e)}`),
      );
    },
    undo: async () => {
      if (!useJournalStore.getState().canUndo) {
        toast.info("Nothing to undo");
        return;
      }
      await useJournalStore.getState().undoLast();
    },
  };
});

/** Cancels whichever transfer (paste or drop) is running. */
export async function cancelRunningTransfer() {
  if (useClipboardStore.getState().pasting) await useClipboardStore.getState().cancelActive();
  else await useFileOpsStore.getState().cancelTransfer();
}

/** Summary of the operation `undo` would revert, or `null`. */
export const nextUndoSummary = (entries: readonly { summary: string; undone: boolean }[]) =>
  entries.find((e) => !e.undone)?.summary ?? null;
