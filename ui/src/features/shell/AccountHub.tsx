import { CircleUser, Info, Keyboard, Palette, PanelLeft, Plug, Settings2, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { MenuItem, MenuLabel, MenuSeparator, Popover } from "../../components/ui/Popover";
import { cx } from "../../lib/cx";
import { SETTINGS_SECTION_LABELS, useAppStore, type SettingsSection } from "../../stores/app";

const ITEMS: { section: SettingsSection; icon: LucideIcon }[] = [
  { section: "appearance", icon: Palette },
  { section: "keymap", icon: Keyboard },
  { section: "rail", icon: PanelLeft },
  { section: "explorer", icon: SlidersHorizontal },
];

/**
 * Top-right hub for external accounts (S3, Git) and every setting.
 * Rendered in the macOS drag strip, or at the right end of each
 * workspace toolbar on Linux / Windows (see WorkspaceToolbar).
 */
export function AccountHub() {
  const [open, setOpen] = useState(false);
  const openSettings = useAppStore((s) => s.openSettings);
  const go = (section: SettingsSection) => {
    setOpen(false);
    openSettings(section);
  };

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button
          type="button"
          aria-label="Accounts and settings"
          title="Accounts and settings"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cx(
            "flex h-7 items-center gap-1.5 rounded-full border border-line px-2 text-fg-secondary transition-colors hover:bg-hover hover:text-fg",
            open ? "bg-hover text-fg" : "bg-canvas",
          )}
        >
          <CircleUser size={15} />
          <Settings2 size={14} />
        </button>
      }
    >
      <div role="menu" aria-label="Accounts and settings">
        <MenuLabel>Accounts</MenuLabel>
        <MenuItem icon={Plug} label="No connections yet" hint="Add…" onSelect={() => go("accounts")} />
        <MenuSeparator />
        <MenuLabel>Settings</MenuLabel>
        {ITEMS.map(({ section, icon }) => (
          <MenuItem key={section} icon={icon} label={SETTINGS_SECTION_LABELS[section]} onSelect={() => go(section)} />
        ))}
        <MenuSeparator />
        <MenuItem icon={Info} label="About Laplace" hint={`v${__APP_VERSION__}`} onSelect={() => go("about")} />
      </div>
    </Popover>
  );
}
