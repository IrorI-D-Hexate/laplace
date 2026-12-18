import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { cx } from "../../lib/cx";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Icon shown inside the field on the left. */
  leading?: ReactNode;
  /** Content shown inside the field on the right (counts, Kbd, clear button). */
  trailing?: ReactNode;
  wrapperClassName?: string;
}

/** Single-line text field on the inset surface. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { leading, trailing, wrapperClassName, className, spellCheck = false, ...rest },
  ref,
) {
  return (
    <div
      className={cx(
        "flex h-8 items-center gap-2 rounded-[var(--radius-control)] border border-line bg-subtle px-2.5 focus-within:border-line-strong",
        wrapperClassName,
      )}
    >
      {leading && <span className="flex shrink-0 text-fg-muted">{leading}</span>}
      <input
        ref={ref}
        spellCheck={spellCheck}
        className={cx("min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-muted", className)}
        {...rest}
      />
      {trailing && <span className="flex shrink-0 items-center gap-1.5">{trailing}</span>}
    </div>
  );
});
