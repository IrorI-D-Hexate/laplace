import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cx } from "../../lib/cx";

const EDGE = 8;

/**
 * Anchored popover. Closes on outside pointer-down and Escape, and flips to
 * the other side when it would overflow the window edge.
 */
export function Popover(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The element that toggles the popover (it should call onOpenChange). */
  trigger: ReactNode;
  /** Preferred horizontal alignment with the trigger. */
  align?: "start" | "end";
  className?: string;
  children: ReactNode;
}) {
  const { open, onOpenChange, trigger, align = "end", className, children } = props;
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ x: "start" | "end"; y: "below" | "above" }>({ x: align, y: "below" });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onOpenChange(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, onOpenChange]);

  // Flip correction: measure once per opening with the preferred placement
  // (restored on close), then adjust. Measuring only once avoids flip-flopping
  // when the panel is wider than the window.
  useLayoutEffect(() => {
    if (!open) {
      setPlace({ x: align, y: "below" });
      return;
    }
    const el = panel.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let x: "start" | "end" = align;
    let y: "below" | "above" = "below";
    if (align === "start" && r.right > window.innerWidth - EDGE) x = "end";
    else if (align === "end" && r.left < EDGE) x = "start";
    if (r.bottom > window.innerHeight - EDGE && r.height < r.top) y = "above";
    if (x !== align || y !== "below") setPlace({ x, y });
  }, [open, align]);

  return (
    <div ref={root} className="relative">
      {trigger}
      {open && (
        <div
          ref={panel}
          className={cx(
            "absolute z-50 min-w-[220px] rounded-[var(--radius-popover)] border border-line bg-popover py-1 shadow-popover",
            place.x === "end" ? "right-0" : "left-0",
            place.y === "below" ? "top-full mt-1.5" : "bottom-full mb-1.5",
            className,
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** Menu row for popovers and context menus. */
export function MenuItem(props: {
  icon?: LucideIcon;
  label: string;
  hint?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  const { icon: Icon, label, hint, danger, disabled, onSelect } = props;
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className={cx(
        "mx-1 flex h-[30px] w-[calc(100%-8px)] items-center gap-2.5 rounded-[5px] px-2 text-left hover:bg-hover disabled:opacity-40",
        danger ? "text-danger" : "text-fg",
      )}
    >
      {Icon && <Icon size={15} className={danger ? "" : "text-fg-secondary"} />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 text-[11px] text-fg-muted">{hint}</span>}
    </button>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="my-1 h-px bg-line" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-3 pt-1.5 pb-1 text-[11.5px] text-fg-muted">{children}</div>;
}
