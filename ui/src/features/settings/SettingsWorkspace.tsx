import { Settings2 } from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { EmptyState } from "../../components/ui/EmptyState";
import { PaneGroup, Pane, PaneHandle } from "../../components/ui/PaneLayout";
import { cx } from "../../lib/cx";
import { SETTINGS_SECTION_LABELS, useAppStore, type SettingsSection } from "../../stores/app";
import { UpcomingWorkspace } from "../shell/UpcomingWorkspace";

const SECTIONS = Object.keys(SETTINGS_SECTION_LABELS) as SettingsSection[];

/** Two-column settings shell; the forms arrive in v0.4.0. */
export function SettingsWorkspace() {
  const section = useAppStore((s) => s.settingsSection);
  const openSettings = useAppStore((s) => s.openSettings);

  return (
    <UpcomingWorkspace title="Settings" icon={Settings2} milestone="v0.4.0">
      <PaneGroup className="h-full">
        <Pane id="settings-nav" defaultSize={220} minSize={180} maxSize={320} fixed>
          <nav aria-label="Settings" className="flex h-full flex-col gap-0.5 bg-panel p-2">
            {SECTIONS.map((s) => (
              <button
                key={s}
                type="button"
                aria-current={s === section ? "page" : undefined}
                onClick={() => openSettings(s)}
                className={cx(
                  "flex h-[var(--sidebar-row-height)] items-center rounded-[var(--radius-control)] px-2.5 text-left",
                  s === section ? "bg-accent-surface text-accent-strong" : "text-fg hover:bg-hover",
                )}
              >
                {SETTINGS_SECTION_LABELS[s]}
              </button>
            ))}
          </nav>
        </Pane>
        <PaneHandle />
        <Pane id="settings-body" minSize={300}>
          {section === "about" ? (
            <EmptyState
              icon={<img src="/icon.png" alt="" width={48} height={48} className="size-12" />}
              title="Laplace"
              description="A fast, lightweight cross-platform file explorer."
              action={<Badge>v{__APP_VERSION__}</Badge>}
            />
          ) : (
            <EmptyState
              title={SETTINGS_SECTION_LABELS[section]}
              description="These settings become editable in v0.4.0."
              action={<Badge>Planned for v0.4.0</Badge>}
            />
          )}
        </Pane>
      </PaneGroup>
    </UpcomingWorkspace>
  );
}
