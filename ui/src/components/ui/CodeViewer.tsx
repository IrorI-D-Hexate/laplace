import { useMemo } from "react";
import { cx } from "../../lib/cx";

/**
 * Monospace text with a line-number gutter. Lines do not wrap so the gutter
 * stays aligned; long lines scroll horizontally. Gutter and body are each a
 * single <pre>, which keeps large previews cheap to render.
 */
export function CodeViewer({ text, startLine = 1, className }: { text: string; startLine?: number; className?: string }) {
  const { body, gutter } = useMemo(() => {
    // A trailing newline does not start a visible line.
    const body = text.endsWith("\n") ? text.slice(0, -1) : text;
    const count = body.split("\n").length;
    const gutter = Array.from({ length: count }, (_, i) => String(startLine + i)).join("\n");
    return { body, gutter };
  }, [text, startLine]);

  return (
    <div className={cx("flex min-w-full bg-canvas font-mono text-[11.5px] leading-[18px]", className)}>
      <pre
        aria-hidden
        className="sticky left-0 m-0 shrink-0 border-r border-line bg-canvas py-3 pr-3 pl-3 text-right tabular-nums text-fg-muted"
      >
        {gutter}
      </pre>
      <pre className="m-0 flex-1 py-3 pr-4 pl-3 whitespace-pre text-fg select-text">{body}</pre>
    </div>
  );
}
