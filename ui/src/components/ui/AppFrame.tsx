import type { ReactNode } from "react";

/**
 * Outer window skeleton ("inset canvas"):
 *
 *   ┌ frame ───────────────────────────────────────┐
 *   │ [macOS only: 32px drag strip   … titlebarEnd] │
 *   │ rail │ ╭ canvas (rounded, 1px hairline) ───╮ │
 *   │ 48px │ │ children                          │ │
 *   │      │ ╰───────────────────────────────────╯ │
 *   │ telemetry (26px)                             │
 *   └──────────────────────────────────────────────┘
 *
 * macOS uses an overlay title bar, so the traffic lights sit over the left
 * 76px of the drag strip. Interactive children of the strip must not carry
 * `data-tauri-drag-region` themselves.
 */
export function AppFrame(props: {
  /** Render the macOS drag strip (overlay title bar). */
  macTitlebar: boolean;
  titlebarEnd?: ReactNode;
  rail: ReactNode;
  telemetry: ReactNode;
  overlay?: ReactNode;
  children: ReactNode;
}) {
  const { macTitlebar, titlebarEnd, rail, telemetry, overlay, children } = props;
  return (
    <div className="flex h-full flex-col bg-frame text-fg">
      {macTitlebar && (
        <header
          data-tauri-drag-region
          className="flex h-[var(--mac-titlebar-height)] shrink-0 items-center justify-end pr-2 pl-[var(--mac-traffic-lights-inset)]"
        >
          {titlebarEnd}
        </header>
      )}
      <div className="flex min-h-0 flex-1">
        {rail}
        <main className={`flex min-w-0 flex-1 flex-col pr-2 ${macTitlebar ? "" : "pt-1.5"}`}>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--radius-canvas)] border border-line bg-canvas">
            {children}
          </div>
        </main>
      </div>
      {telemetry}
      {overlay}
    </div>
  );
}
