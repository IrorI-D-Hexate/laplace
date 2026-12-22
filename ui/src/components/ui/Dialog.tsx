import { useEffect, useRef, type ReactNode } from "react";
import { cx } from "../../lib/cx";

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Modal dialog: traps Tab focus, closes on Escape, and runs `onConfirm` on
 * Enter (outside multi-line fields and buttons). The element marked
 * `data-autofocus` (else the first focusable one) gets focus on open; focus
 * returns to the opener on close.
 */
export function Dialog(props: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  onConfirm?: () => void;
  footer?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const { open, title, onClose, onConfirm, footer, className, children } = props;
  const panel = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const preferred = panel.current?.querySelector<HTMLElement>("[data-autofocus]");
    const first = preferred ?? panel.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel.current)?.focus();
    const onDocKey = (e: KeyboardEvent) => {
      if (e.isComposing || panel.current?.contains(e.target as Node)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      } else if (e.key === "Tab") {
        const target = panel.current?.querySelector<HTMLElement>(FOCUSABLE);
        if (target) {
          e.preventDefault();
          target.focus();
        }
      }
    };
    document.addEventListener("keydown", onDocKey, true);
    return () => {
      document.removeEventListener("keydown", onDocKey, true);
      opener?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Enter" && onConfirm && !["TEXTAREA", "BUTTON"].includes((e.target as HTMLElement).tagName)) {
      // A focused button activates itself; Enter elsewhere confirms.
      e.preventDefault();
      onConfirm();
    } else if (e.key === "Tab") {
      const nodes = panel.current ? [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)] : [];
      if (!nodes.length) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panel.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || active === panel.current)) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-frame/60" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={cx("w-[420px] max-w-[calc(100vw-32px)] rounded-[var(--radius-canvas)] border border-line bg-popover shadow-popover outline-none", className)}
      >
        <h2 className="px-5 pt-4 pb-2 text-[14px] font-semibold text-fg">{title}</h2>
        {children && <div className="px-5 pb-4 text-fg-secondary">{children}</div>}
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}
