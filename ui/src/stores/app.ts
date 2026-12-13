import { create } from "zustand";

export type PageKind = "explorer" | "search" | "git" | "s3" | "settings";

/** Workspaces shown in the left rail. Settings opens from the AccountHub instead. */
export const RAIL_WORKSPACES = ["explorer", "search", "git", "s3"] as const satisfies readonly PageKind[];

export const PAGE_LABELS: Record<PageKind, string> = {
  explorer: "Explorer",
  search: "Search",
  git: "Git",
  s3: "S3",
  settings: "Settings",
};

/** Settings categories (v0.4.0 builds the forms; AccountHub links to them now). */
export type SettingsSection = "accounts" | "appearance" | "keymap" | "rail" | "explorer" | "about";

export const SETTINGS_SECTION_LABELS: Record<SettingsSection, string> = {
  accounts: "Accounts & Connections",
  appearance: "Appearance",
  keymap: "Keymap",
  rail: "Workspace Rail",
  explorer: "Explorer",
  about: "About",
};

interface AppState {
  page: PageKind;
  settingsSection: SettingsSection;
  setPage: (page: PageKind) => void;
  openSettings: (section?: SettingsSection) => void;
}

export const useAppStore = create<AppState>((set) => ({
  page: "explorer",
  settingsSection: "accounts",
  setPage: (page) => set({ page }),
  openSettings: (section) => set((s) => ({ page: "settings", settingsSection: section ?? s.settingsSection })),
}));
