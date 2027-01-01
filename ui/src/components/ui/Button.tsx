import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "../../lib/cx";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-accent text-canvas hover:brightness-105",
  secondary: "border border-line bg-canvas text-fg hover:bg-hover",
  ghost: "text-fg-secondary hover:bg-hover hover:text-fg",
  danger: "text-danger hover:bg-hover",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  icon?: ReactNode;
}

/** Text button, 28px high. */
export function Button({ variant = "secondary", icon, className, children, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] px-2.5 text-[length:var(--font-size-small)] font-medium transition-colors disabled:pointer-events-none disabled:opacity-40",
        VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> {
  /** Accessible name, also used for the tooltip. */
  label: string;
  /** Shortcut appended to the tooltip, e.g. "Ctrl+H". */
  shortcut?: string;
  active?: boolean;
  size?: "sm" | "md";
}

/** Square icon-only button (24px / 28px). */
export function IconButton({ label, shortcut, active, size = "md", className, children, type = "button", ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={active}
      className={cx(
        "flex shrink-0 items-center justify-center rounded-[var(--radius-control)] transition-colors disabled:pointer-events-none disabled:opacity-35",
        size === "sm" ? "size-6" : "size-7",
        active ? "bg-accent-surface text-accent-strong" : "text-fg-secondary hover:bg-hover hover:text-fg",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
