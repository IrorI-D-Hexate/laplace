import { create } from "zustand";
import { displayName, filterEntries, pathKey, sortEntries } from "../lib/entries";
import {
  api,
  isDirLike,
  LaplaceError,
  type Crumb,
  type FileEntry,
  type PathRef,
  type SidebarPlaces,
  type SortKey,
  type TrashEntry,
} from "../lib/ipc";
import { shortcutLabel } from "../lib/keymap";
import { load, loadArray, save } from "../lib/persist";
import { platform } from "../lib/platform";
import { useClipboardStore } from "./clipboard";
import { useFileOpsStore } from "./fileOps";
import { useJournalStore } from "./journal";
import { toast } from "./toast";

export { pathKey as entryKey } from "../lib/entries";

export type ViewMode = "list" | "grid";
/** `dir`: a real directory. `trash`: the FreeDesktop trash as a virtual view. */
export type ExplorerView = "dir" | "trash";

export interface ColumnWidths {
  name: number;
  size: number;
  modified: number;
  kind: number;
}

interface Prefs {
  viewMode: ViewMode;
  showHidden: boolean;
  sortKey: SortKey;
  sortAsc: boolean;
  columns: ColumnWidths;
}

const DEFAULT_PREFS: Prefs = {
  viewMode: "list",
  showHidden: false,
  sortKey: "name",
  sortAsc: true,
  columns: { name: 360, size: 90, modified: 170, kind: 120 },
};

export const MIN_COLUMN_WIDTH = 60;
const MAX_RECENT = 8;

interface NavigateOptions {
  /** Record in history (default true). */
  push?: boolean;
  /** Keep selection and scroll (used by watcher-triggered reloads). */
  silent?: boolean;
}

interface ExplorerState extends Prefs {
  view: ExplorerView;
  cwd: PathRef | null;
  parent: PathRef | null;
  breadcrumbs: Crumb[];
  /** Raw entries as listed. */
  entries: FileEntry[];
  /** Entries after search filter and sort: what is on screen. */
  visible: FileEntry[];
  hiddenCount: number;
  loading: boolean;
  error: LaplaceError | null;
  /** Set when automatic refresh is unavailable (e.g. inotify limit). */
  watchNotice: string | null;

  back: PathRef[];
  forward: PathRef[];

  selected: Set<string>;
  /** Index (in `visible`) of the keyboard cursor. */
  focus: number | null;
  /** Index where a Shift range selection starts. */
  anchor: number | null;
  /** Monotonic counter bumped when an entry must be scrolled into view. */
  revealSeq: number;
  /** Columns in grid view, reported by the grid for keyboard navigation. */
  gridColumns: number;

  searchOpen: boolean;
  query: string;

  places: SidebarPlaces | null;
  favorites: PathRef[];
  recent: PathRef[];

  trash: TrashEntry[];
  trashSelected: Set<string>;

  // navigation
  navigate: (dir: PathRef, opts?: NavigateOptions) => Promise<void>;
  openInitial: () => Promise<void>;
  goBack: () => void;
  goForward: () => void;
  goParent: () => void;
  reload: (silent?: boolean) => Promise<void>;
  activate: (entry: FileEntry) => void;
  activateFocused: () => void;

  // selection
  clickEntry: (index: number, mods: { shift: boolean; toggle: boolean }) => void;
  focusEntry: (index: number) => void;
  moveFocus: (delta: number, extend: boolean) => void;
  focusEdge: (edge: "start" | "end", extend: boolean) => void;
  selectAll: () => void;
  clearSelection: () => void;
  selectedEntries: () => FileEntry[];
  /**
   * Reloads the listing, then selects `entry` alone and moves the cursor to
   * it (the list scrolls it into view). Used after create / rename.
   */
  revealEntry: (entry: PathRef) => Promise<void>;

  // view
  setSort: (key: SortKey) => void;
  setViewMode: (mode: ViewMode) => void;
  toggleHidden: () => void;
  setColumnWidth: (col: keyof ColumnWidths, width: number) => void;
  setGridColumns: (n: number) => void;
  openSearch: () => void;
  closeSearch: () => void;
  setQuery: (q: string) => void;

  // sidebar
  loadPlaces: () => Promise<void>;
  toggleFavorite: (dir: PathRef) => void;
  isFavorite: (dir: PathRef | null) => boolean;

  // file operations
  moveSelectionToTrash: (entries?: FileEntry[]) => Promise<void>;
  openTrash: () => Promise<void>;
  toggleTrashSelection: (id: PathRef, additive: boolean) => void;
  restoreTrash: () => Promise<void>;
  purgeTrash: (skipConfirm?: boolean) => Promise<void>;
}

function persistPrefs(s: Prefs) {
  const { viewMode, showHidden, sortKey, sortAsc, columns } = s;
  save("explorer-prefs", { viewMode, showHidden, sortKey, sortAsc, columns });
}

function computeVisible(entries: FileEntry[], query: string, key: SortKey, asc: boolean) {
  return sortEntries(filterEntries(entries, query), key, asc);
}

const samePath = (a: PathRef | null, b: PathRef | null) => !!a && !!b && pathKey(a) === pathKey(b);

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Ignore responses for directories the user already left.
let navSeq = 0;

export const useExplorerStore = create<ExplorerState>((set, get) => {
  const prefs = load<Prefs>("explorer-prefs", DEFAULT_PREFS);

  const updateVisible = (patch: Partial<ExplorerState>) => {
    const s = { ...get(), ...patch };
    const visible = computeVisible(s.entries, s.query, s.sortKey, s.sortAsc);
    // Keep the selection, drop the cursor if it fell off the list.
    const focus = s.focus != null && s.focus < visible.length ? s.focus : null;
    set({ ...patch, visible, focus, anchor: focus });
  };

  const rememberRecent = (dir: PathRef) => {
    const recent = [dir, ...get().recent.filter((r) => !samePath(r, dir))].slice(0, MAX_RECENT);
    set({ recent });
    save("recent", recent);
  };

  const select = (keys: Iterable<string>, focus: number | null, anchor: number | null) =>
    set({ selected: new Set(keys), focus, anchor });

  return {
    ...prefs,
    view: "dir",
    cwd: null,
    parent: null,
    breadcrumbs: [],
    entries: [],
    visible: [],
    hiddenCount: 0,
    loading: false,
    error: null,
    watchNotice: null,
    back: [],
    forward: [],
    selected: new Set(),
    focus: null,
    anchor: null,
    revealSeq: 0,
    gridColumns: 1,
    searchOpen: false,
    query: "",
    places: null,
    favorites: loadArray<PathRef>("favorites"),
    recent: loadArray<PathRef>("recent"),
    trash: [],
    trashSelected: new Set(),

    navigate: async (dir, { push = true, silent = false } = {}) => {
      const seq = ++navSeq;
      const before = get();
      if (!silent) set({ loading: true });
      try {
        const res = await api.listDir(dir, { showHidden: get().showHidden });
        if (seq !== navSeq) return;
        const s = get();
        const changedDir = !samePath(s.cwd, res.dir) || s.view !== "dir";
        const history =
          push && changedDir && s.cwd && s.view === "dir" ? { back: [...s.back, s.cwd], forward: [] } : {};
        const keep = silent && !changedDir;
        set({
          ...history,
          view: "dir",
          cwd: res.dir,
          parent: res.parent,
          breadcrumbs: res.breadcrumbs,
          hiddenCount: res.hiddenCount,
          loading: false,
          error: null,
          ...(keep ? {} : { selected: new Set<string>(), focus: null, anchor: null, query: "", searchOpen: false }),
        });
        if (changedDir) {
          useFileOpsStore.getState().resetTransient();
        }
        if (keep) {
          // Drop selections whose files disappeared.
          const alive = new Set(res.entries.map(pathKey));
          const nextSelected = new Set([...get().selected].filter((k) => alive.has(k)));
          set({ selected: nextSelected });
          const ops = useFileOpsStore.getState();
          if (ops.renaming && !alive.has(ops.renaming)) ops.cancelRename();
          if (ops.menu?.target === "entries") {
            const menuAlive = ops.menu.entries
              ? ops.menu.entries.some((e) => alive.has(pathKey(e)))
              : nextSelected.size > 0;
            if (!menuAlive) ops.closeMenu();
          }
        }
        updateVisible({ entries: res.entries });
        if (changedDir) {
          rememberRecent(res.dir);
          api.watchDir(res.dir).then(
            () => set({ watchNotice: null }),
            (e: LaplaceError) =>
              set({
                watchNotice:
                  e.code === "watch_limit"
                    ? "Automatic refresh is off: the inotify watch limit was reached. Press F5 to reload."
                    : `Automatic refresh is off: ${e.message}`,
              }),
          );
        }
      } catch (e) {
        if (seq !== navSeq) return;
        const err = e instanceof LaplaceError ? e : new LaplaceError("other", errorMessage(e));
        if (silent) {
          // The watched directory vanished or became unreadable.
          set({ error: err });
          return;
        }
        // Stay where we were and report the failure.
        set({ loading: false });
        if (before.cwd && before.view === "dir" && !samePath(before.cwd, dir)) toast.error(err.message);
        else set({ error: err, entries: [], visible: [], cwd: before.cwd ?? dir });
      }
    },

    openInitial: async () => {
      void get().loadPlaces();
      void useJournalStore.getState().refresh();
      try {
        const launch = await api.launchDir();
        if (launch) return get().navigate(launch, { push: false });
        const places = get().places ?? (await api.sidebarPlaces());
        const home = places.user.find((p) => p.kind === "home") ?? places.volumes[0];
        const fallback = platform === "windows" ? "C:\\" : "/";
        return get().navigate(home ?? { path: fallback }, { push: false });
      } catch (e) {
        set({ error: e instanceof LaplaceError ? e : new LaplaceError("other", errorMessage(e)) });
      }
    },

    goBack: () => {
      const s = get();
      if (s.view === "trash") {
        if (s.cwd) void s.navigate(s.cwd, { push: false });
        return;
      }
      const prev = s.back[s.back.length - 1];
      if (!prev || !s.cwd) return;
      set({ back: s.back.slice(0, -1), forward: [s.cwd, ...s.forward] });
      void s.navigate(prev, { push: false });
    },

    goForward: () => {
      const s = get();
      const next = s.forward[0];
      if (!next || !s.cwd || s.view !== "dir") return;
      set({ forward: s.forward.slice(1), back: [...s.back, s.cwd] });
      void s.navigate(next, { push: false });
    },

    goParent: () => {
      const s = get();
      if (s.view === "dir" && s.parent) void s.navigate(s.parent);
    },

    reload: async (silent = false) => {
      const s = get();
      if (s.view === "trash") return s.openTrash();
      if (s.cwd) return s.navigate(s.cwd, { push: false, silent });
    },

    activate: (entry) => {
      if (isDirLike(entry)) {
        void get().navigate(entry);
      } else if (entry.isBrokenLink) {
        toast.error(`"${entry.name}" is a broken link (→ ${entry.linkTarget ?? "?"})`);
      } else {
        api.openDefault(entry).catch((e: unknown) => toast.error(errorMessage(e)));
      }
    },

    activateFocused: () => {
      const s = get();
      const e = s.focus != null ? s.visible[s.focus] : s.selected.size === 1 ? s.selectedEntries()[0] : undefined;
      if (e) s.activate(e);
    },

    clickEntry: (index, { shift, toggle }) => {
      const s = get();
      const entry = s.visible[index];
      if (!entry) return;
      const key = pathKey(entry);
      const renaming = useFileOpsStore.getState().renaming;
      if (renaming && renaming !== key) useFileOpsStore.getState().cancelRename();
      if (shift && s.anchor != null) {
        const [a, b] = s.anchor < index ? [s.anchor, index] : [index, s.anchor];
        const range = s.visible.slice(a, b + 1).map(pathKey);
        const base = toggle ? [...s.selected] : [];
        set({ selected: new Set([...base, ...range]), focus: index });
      } else if (toggle) {
        const next = new Set(s.selected);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        set({ selected: next, focus: index, anchor: index });
      } else {
        select([key], index, index);
      }
    },

    focusEntry: (index) => {
      const s = get();
      const entry = s.visible[index];
      if (!entry) return;
      set({ selected: new Set([pathKey(entry)]), focus: index, anchor: index, revealSeq: s.revealSeq + 1 });
    },

    moveFocus: (delta, extend) => {
      const s = get();
      if (!s.visible.length) return;
      const from = s.focus ?? (delta > 0 ? -1 : s.visible.length);
      const to = Math.max(0, Math.min(s.visible.length - 1, from + delta));
      if (extend) {
        const anchor = s.anchor ?? to;
        const [a, b] = anchor < to ? [anchor, to] : [to, anchor];
        set({ selected: new Set(s.visible.slice(a, b + 1).map(pathKey)), focus: to, anchor });
      } else {
        const e = s.visible[to];
        if (e) select([pathKey(e)], to, to);
      }
    },

    focusEdge: (edge, extend) => {
      const s = get();
      const n = s.visible.length;
      if (!n) return;
      s.moveFocus(edge === "start" ? -n : n, extend);
    },

    selectAll: () => {
      const s = get();
      set({ selected: new Set(s.visible.map(pathKey)) });
    },

    clearSelection: () => set({ selected: new Set(), anchor: null }),

    selectedEntries: () => {
      const s = get();
      return s.visible.filter((e) => s.selected.has(pathKey(e)));
    },

    revealEntry: async (entry) => {
      await get().reload(true);
      const key = pathKey(entry);
      let index = get().visible.findIndex((e) => pathKey(e) === key);
      if (index < 0 && get().query) {
        // Hidden by the filter: drop it so the new item can be shown.
        updateVisible({ query: "", searchOpen: false });
        index = get().visible.findIndex((e) => pathKey(e) === key);
      }
      if (index >= 0) {
        set({ selected: new Set([key]), focus: index, anchor: index, revealSeq: get().revealSeq + 1 });
      } else {
        select([], null, null);
        const maybeEntry = entry as Partial<FileEntry>;
        const name = typeof maybeEntry.name === "string" ? maybeEntry.name : displayName(entry);
        const isHiddenEntry =
          maybeEntry.isHidden === true || name.startsWith(".") || get().entries.some((e) => pathKey(e) === key);
        if (!get().showHidden && isHiddenEntry) {
          toast.info(`"${name}" is hidden (${shortcutLabel("toggleHidden")} to show hidden files)`);
        }
      }
    },

    setSort: (key) => {
      useFileOpsStore.getState().closeMenu();
      const s = get();
      const sortAsc = s.sortKey === key ? !s.sortAsc : true;
      updateVisible({ sortKey: key, sortAsc, focus: null });
      persistPrefs(get());
    },

    setViewMode: (viewMode) => {
      useFileOpsStore.getState().closeMenu();
      set({ viewMode });
      persistPrefs(get());
    },

    toggleHidden: () => {
      set({ showHidden: !get().showHidden });
      persistPrefs(get());
      void get().reload(true);
    },

    setColumnWidth: (col, width) => {
      set({ columns: { ...get().columns, [col]: Math.max(MIN_COLUMN_WIDTH, Math.round(width)) } });
      persistPrefs(get());
    },

    setGridColumns: (gridColumns) => {
      if (gridColumns !== get().gridColumns) set({ gridColumns });
    },

    openSearch: () => set({ searchOpen: true }),
    closeSearch: () => updateVisible({ searchOpen: false, query: "" }),
    setQuery: (query) => updateVisible({ query, focus: null }),

    loadPlaces: async () => {
      try {
        set({ places: await api.sidebarPlaces() });
      } catch (e) {
        console.warn("[laplace] sidebar places unavailable", e);
      }
    },

    toggleFavorite: (dir) => {
      const s = get();
      const favorites = s.isFavorite(dir) ? s.favorites.filter((f) => !samePath(f, dir)) : [...s.favorites, dir];
      set({ favorites });
      save("favorites", favorites);
    },

    isFavorite: (dir) => !!dir && get().favorites.some((f) => samePath(f, dir)),

    moveSelectionToTrash: async (entries) => {
      const s = get();
      if (s.view !== "dir") return;
      const items = entries ?? s.selectedEntries();
      if (!items.length) return;
      try {
        // Journaled in the backend, so the move can be undone.
        await api.trashItems(items);
        // Trashed entries must not linger in the clipboard (dimmed rows, failing paste).
        useClipboardStore.getState().prune(items);
        toast.info(items.length === 1 ? `Moved "${items[0]!.name}" to Trash` : `Moved ${items.length} items to Trash`);
        await get().reload(true);
      } catch (e) {
        toast.error(errorMessage(e));
      } finally {
        await useJournalStore.getState().refresh();
      }
    },

    openTrash: async () => {
      useFileOpsStore.getState().resetTransient();
      set({ loading: true });
      try {
        const trash = await api.listTrash();
        set({ view: "trash", trash, trashSelected: new Set(), loading: false, error: null, searchOpen: false, query: "" });
      } catch (e) {
        set({ loading: false });
        toast.error(errorMessage(e));
      }
    },

    toggleTrashSelection: (id, additive) => {
      const key = pathKey(id);
      const next = new Set(additive ? get().trashSelected : []);
      if (additive && next.has(key)) next.delete(key);
      else next.add(key);
      set({ trashSelected: next });
    },

    restoreTrash: async () => {
      const s = get();
      const ids = s.trash.filter((t) => s.trashSelected.has(pathKey(t.id))).map((t) => t.id);
      if (!ids.length) return;
      try {
        await api.restoreTrash(ids);
        toast.info(`Restored ${ids.length} item${ids.length > 1 ? "s" : ""}`);
      } catch (e) {
        toast.error(errorMessage(e));
      }
      await get().openTrash();
    },

    purgeTrash: async (skipConfirm = false) => {
      const s = get();
      const ids = s.trash.filter((t) => s.trashSelected.has(pathKey(t.id))).map((t) => t.id);
      if (!ids.length) return;
      if (!skipConfirm && !window.confirm(`Permanently delete ${ids.length} item${ids.length > 1 ? "s" : ""}? This cannot be undone.`)) return;
      try {
        await api.purgeTrash(ids);
      } catch (e) {
        toast.error(errorMessage(e));
      }
      await get().openTrash();
    },
  };
});
