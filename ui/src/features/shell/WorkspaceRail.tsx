import { Database, Folder, GitBranch, Search, type LucideIcon } from "lucide-react";
import { cx } from "../../lib/cx";
import { PAGE_LABELS, RAIL_WORKSPACES, useAppStore } from "../../stores/app";

const ICONS: Record<(typeof RAIL_WORKSPACES)[number], LucideIcon> = {
  explorer: Folder,
  search: Search,
  git: GitBranch,
  s3: Database,
};

/** 48px left rail: brand mark + the four workspaces. */
export function WorkspaceRail() {
  const page = useAppStore((s) => s.page);
  const setPage = useAppStore((s) => s.setPage);

  return (
    <nav aria-label="Workspaces" className="flex h-full w-[var(--rail-width)] shrink-0 flex-col items-center gap-1 pt-2.5">
      <img
        src="/icon.png"
        alt="Laplace"
        width={22}
        height={22}
        className="pointer-events-none mb-3 size-[22px] rounded-[5px] select-none [filter:var(--brand-mark-shadow)]"
      />
      {RAIL_WORKSPACES.map((p) => {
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
            className={cx(
              "relative flex size-9 items-center justify-center rounded-lg transition-colors",
              active ? "bg-canvas text-fg shadow-[0_0_0_1px_var(--border-subtle)]" : "text-fg-muted hover:bg-hover hover:text-fg",
            )}
          >
            {active && (
              <span
                aria-hidden
                className="absolute top-1/2 -left-1.5 h-4 w-[var(--indicator-width)] -translate-y-1/2 rounded-full bg-accent"
              />
            )}
            <Icon size={18} strokeWidth={1.75} />
          </button>
        );
      })}
    </nav>
  );
}
