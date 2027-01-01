import { create } from "zustand";
import { api, type JournalEntrySummary } from "../lib/ipc";
import { useExplorerStore } from "./explorer";
import { toast } from "./toast";

/** The whole journal (backend capacity), so `canUndo` is exact. */
const LIST_LIMIT = 200;

/** Monotonic refresh counter: only the newest request may update the state. */
let refreshSeq = 0;

interface JournalState {
  /** Newest first. */
  entries: JournalEntrySummary[];
  /** True if some listed entry can still be undone. */
  canUndo: boolean;
  /** Re-reads the journal. Call after every file operation. */
  refresh: () => Promise<void>;
  /** Undoes the newest not-yet-undone operation; toasts the result. */
  undoLast: () => Promise<JournalEntrySummary | null>;
  /** Undoes one entry; toasts the result. */
  undoEntry: (id: number) => Promise<JournalEntrySummary | null>;
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

const withEntries = (entries: JournalEntrySummary[]) => ({
  entries,
  canUndo: entries.some((e) => !e.undone),
});

export const useJournalStore = create<JournalState>((set, get) => {
  /** Runs an undo, then refreshes the journal and the listing. */
  const runUndo = async (undo: () => Promise<JournalEntrySummary>) => {
    try {
      const entry = await undo();
      toast.info(`Undone: ${entry.summary}`);
      return entry;
    } catch (e) {
      // `undo_unavailable` explains why it is unsafe (target moved, slot taken, …).
      toast.error(errorMessage(e));
      return null;
    } finally {
      await get().refresh();
      await useExplorerStore.getState().reload(true);
    }
  };

  return {
    entries: [],
    canUndo: false,

    refresh: async () => {
      try {
        const seq = ++refreshSeq;
        const entries = await api.listJournal(LIST_LIMIT);
        if (seq === refreshSeq) set(withEntries(entries));
      } catch {
        // Outside Tauri (or a transient error): keep the last known state.
      }
    },

    undoLast: () => runUndo(api.undoLast),
    undoEntry: (id) => runUndo(() => api.undoEntry(id)),
  };
});
