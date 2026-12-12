import { create } from "zustand";

export type PageKind = "explorer" | "search" | "git" | "s3" | "extensions" | "settings";

export const PAGES: readonly PageKind[] = ["explorer", "search", "git", "s3", "extensions", "settings"];

export const PAGE_LABELS: Record<PageKind, string> = {
  explorer: "Explorer",
  search: "Search",
  git: "Git",
  s3: "S3",
  extensions: "Extensions",
  settings: "Settings",
};

interface AppState {
  page: PageKind;
  setPage: (page: PageKind) => void;
}

export const useAppStore = create<AppState>((set) => ({
  page: "explorer",
  setPage: (page) => set({ page }),
}));
