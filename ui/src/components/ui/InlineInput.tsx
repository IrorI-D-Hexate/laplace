import { useEffect, useRef, useState } from "react";
import { cx } from "../../lib/cx";

export type InlineCommitReason = "enter" | "blur";

/**
 * In-place text field (e.g. renaming a list row). Focuses itself and selects
 * `selectRange` (default: everything) on mount. `Enter` and blur commit,
 * `Escape` cancels. `onCommit` may return `false` (or a promise of it) to
 * keep editing; while it is pending further commits are ignored. Pointer and
 * key events do not bubble to the row underneath.
 */
export function InlineInput(props: {
  initialValue: string;
  selectRange?: readonly [number, number];
  onCommit: (value: string, reason: InlineCommitReason) => boolean | void | Promise<boolean | void>;
  onCancel: () => void;
  ariaLabel?: string;
  className?: string;
}) {
  const { initialValue, selectRange, onCommit, onCancel, ariaLabel, className } = props;
  const ref = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initialValue);
  const busy = useRef(false);
  const done = useRef(false);
  const mounted = useRef(false);
  const initialRange = useRef(selectRange);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  // Only on mount: later prop changes must not reset the caret.
  // If unmounted while still editing (e.g. virtualizer scroll), cancel cleanly
  // after a microtask so React StrictMode's synchronous dev re-mount is unaffected.
  useEffect(() => {
    mounted.current = true;
    const el = ref.current;
    if (el) {
      el.focus({ preventScroll: true });
      const [start, end] = initialRange.current ?? [0, el.value.length];
      el.setSelectionRange(start, end);
    }
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current && !done.current && !busy.current) {
          done.current = true;
          onCancelRef.current();
        }
      });
    };
  }, []);

  const commit = async (reason: InlineCommitReason) => {
    if (busy.current || done.current) return;
    busy.current = true;
    try {
      const keep = (await onCommit(value, reason)) === false;
      if (!keep) done.current = true;
      else if (reason === "enter") ref.current?.focus({ preventScroll: true });
    } finally {
      busy.current = false;
    }
  };

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <input
      ref={ref}
      value={value}
      aria-label={ariaLabel}
      spellCheck={false}
      autoComplete="off"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => void commit("blur")}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          void commit("enter");
        } else if (e.key === "Escape") {
          e.preventDefault();
          if (done.current || busy.current) return;
          done.current = true;
          onCancel();
        }
      }}
      onPointerDown={stop}
      onClick={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      className={cx(
        "h-6 min-w-0 rounded-[4px] border border-line-strong bg-canvas px-1.5 text-fg outline-none select-text",
        className,
      )}
    />
  );
}
