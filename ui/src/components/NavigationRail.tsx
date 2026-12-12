import { Database, Folder, GitBranch, LayoutDashboard, Search, Settings, type LucideIcon } from "lucide-react";
import { PAGE_LABELS, PAGES, useAppStore, type PageKind } from "../stores/app";

const ICONS: Record<PageKind, LucideIcon> = {
  explorer: Folder,
  search: Search,
  git: GitBranch,
  s3: Database,
  extensions: LayoutDashboard,
  settings: Settings,
};

/** 64px left rail switching between the six pages. */
export function NavigationRail() {
  const page = useAppStore((s) => s.page);
  const setPage = useAppStore((s) => s.setPage);

  return (
    <nav aria-label="Pages" className="flex h-full w-16 shrink-0 flex-col items-center gap-2 border-r border-border bg-rail-bg py-4">
      {PAGES.map((p) => {
        const Icon = ICONS[p];
        const active = p === page;
        return (
          <button
            key={p}
            type="button"
            title={PAGE_LABELS[p]}
            aria-label={PAGE_LABELS[p]}
            aria-current={active ? "page" : undefined}
            onClick={() => setPage(p)}
            className={
              "flex size-12 items-center justify-center rounded-lg transition-colors " +
              (active ? "bg-rail-active-bg text-accent-strong shadow-sm" : "text-rail-text hover:bg-rail-hover")
            }
          >
            <Icon size={20} />
          </button>
        );
      })}
    </nav>
  );
}
