import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "../../lib/cx";

const EDGE = 8;
const ITEMS = '[role="menuitem"]:not(:disabled)';

export interface MenuPoint {
  x: number;
  y: number;
}

/**
 * Menu opened at a point (right-click). Flips to the other side of the
 * pointer when it would overflow the window, closes on outside pointer-down,
 * scroll, resize, window blur, Escape and Tab, and moves focus between items
 * with the arrow keys / Home / End. Use `MenuItem` / `MenuSeparator` /
 * `MenuLabel` from `Popover` as children; selecting an item does not close
 * the menu by itself, so the owner should close it in `onSelect`.
 */
export function ContextMenu(props: {
  /** Viewport (client) coordinates, or `null` when closed. */
  at: MenuPoint | null;
  onClose: () => void;
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const { at, onClose, label, className, children } = props;
  const panel = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const open = at !== null;
  const atX = at?.x ?? 0;
  const atY = at?.y ?? 0;
  const openKey = open ? `${atX},${atY}` : null;

  const [pos, setPos] = useState<{ x: number; y: number; key: string } | null>(null);
  const focusedKeyRef = useRef<string | null>(null);
  const readyPos = openKey !== null && pos?.key === openKey ? pos : null;

  // Measure at the pointer, then flip / clamp into the window.
  useLayoutEffect(() => {
    if (!open || openKey === null) {
      setPos(null);
      focusedKeyRef.current = null;
      return;
    }
    const el = panel.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    let x = atX;
    let y = atY;
    if (x + width > window.innerWidth - EDGE) x = atX - width;
    if (y + height > window.innerHeight - EDGE) y = atY - height;
    x = Math.max(EDGE, Math.min(x, window.innerWidth - width - EDGE));
    y = Math.max(EDGE, Math.min(y, window.innerHeight - height - EDGE));
    setPos({ x, y, key: openKey });
  }, [open, atX, atY, openKey]);

  // Focus only after positioning is ready and the menu is visible (never while hidden).
  useLayoutEffect(() => {
    if (!readyPos || !openKey || focusedKeyRef.current === openKey) return;
    const el = panel.current;
    if (!el) return;
    focusedKeyRef.current = openKey;
    (el.querySelector<HTMLElement>(ITEMS) ?? el).focus({ preventScroll: true });
  }, [readyPos, openKey]);

  useEffect(() => {
    if (!open) return;
    const close = () => onCloseRef.current();
    const onDown = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node)) close();
    };
    const onScroll = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        close();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  if (!at) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Keep list navigation / shortcuts from reaching the page underneath.
    e.stopPropagation();
    const items = panel.current ? [...panel.current.querySelectorAll<HTMLElement>(ITEMS)] : [];
    if (e.key === "Tab") {
      e.preventDefault();
      onClose();
      return;
    }
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    if (e.key === "ArrowDown") next = items[(i + 1) % items.length];
    else if (e.key === "ArrowUp") next = items[i <= 0 ? items.length - 1 : i - 1];
    else if (e.key === "Home") next = items[0];
    else if (e.key === "End") next = items[items.length - 1];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  const p = readyPos ?? at;
  return (
    <div
      ref={panel}
      role="menu"
      tabIndex={-1}
      aria-label={label}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: p.x, top: p.y, opacity: readyPos ? 1 : 0 }}
      className={cx(
        "fixed z-[55] min-w-[220px] rounded-[var(--radius-popover)] border border-line bg-popover py-1 shadow-popover outline-none",
        className,
      )}
    >
      {children}
    </div>
  );
}
