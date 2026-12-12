import {
  ChevronRight,
  CircleUser,
  GalleryVerticalEnd,
  LayoutDashboard,
  Palette,
  Settings,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../stores/app";

interface Props {
  accountName?: string;
  accountPlan?: string;
}

type Action = "settings" | "keymap" | "themes" | "icon-themes" | "extensions" | "sign-out";

const ITEMS: { action: Action; label: string; icon: LucideIcon; ready: boolean }[] = [
  { action: "settings", label: "Settings", icon: Settings, ready: true },
  { action: "keymap", label: "Keymap", icon: SquareTerminal, ready: false },
  { action: "themes", label: "Themes…", icon: Palette, ready: false },
  { action: "icon-themes", label: "Icon Themes…", icon: GalleryVerticalEnd, ready: false },
  { action: "extensions", label: "Extensions", icon: LayoutDashboard, ready: true },
];

/** Account button with popup menu (ported from the GPUI UnifiedToolbar). */
export function AccountMenu({ accountName = "Guest", accountPlan = "" }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const setPage = useAppStore((s) => s.setPage);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const run = (action: Action) => {
    setOpen(false);
    switch (action) {
      case "settings":
        return setPage("settings");
      case "extensions":
        return setPage("extensions");
      case "sign-out":
        return console.info("[laplace] sign out requested");
      default:
        return console.info(`[laplace] account menu "${action}" is not implemented yet`);
    }
  };

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label="Account"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex size-7 items-center justify-center rounded-lg text-fg-secondary hover:bg-bg-hover"
      >
        <CircleUser size={18} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-1 min-w-[220px] rounded-lg border border-border bg-bg py-1 shadow-lg"
        >
          <div className="flex items-center gap-2 px-3 py-2 opacity-90">
            <CircleUser size={16} className="text-fg-secondary" />
            <div className="flex flex-col">
              <span className="text-[13px] text-fg">{accountName}</span>
              {accountPlan && <span className="text-xs text-fg-secondary">{accountPlan}</span>}
            </div>
          </div>
          <Separator />
          {ITEMS.map(({ action, label, icon: Icon, ready }) => (
            <MenuItem key={action} onClick={() => run(action)} icon={Icon} label={label} hint={ready ? undefined : "Soon"} />
          ))}
          <Separator />
          <MenuItem onClick={() => run("sign-out")} icon={ChevronRight} label="Sign Out" />
        </div>
      )}
    </div>
  );
}

function Separator() {
  return <div className="my-1 h-px bg-border" />;
}

function MenuItem(props: { onClick: () => void; icon: LucideIcon; label: string; hint?: string }) {
  const { onClick, icon: Icon, label, hint } = props;
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-fg hover:bg-bg-hover"
    >
      <Icon size={15} className="text-fg-secondary" />
      <span className="flex-1">{label}</span>
      {hint && <span className="text-[11px] text-muted">{hint}</span>}
    </button>
  );
}
