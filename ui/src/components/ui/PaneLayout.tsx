import type { ComponentProps, ReactNode } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { cx } from "../../lib/cx";

/**
 * Thin wrappers around react-resizable-panels so features never style the
 * splitter themselves. Usage:
 *
 *   <PaneGroup>
 *     <Pane id="side" defaultSize={220} fixed>…</Pane>
 *     <PaneHandle />
 *     <Pane id="main" minSize={280}>…</Pane>
 *   </PaneGroup>
 */
export function PaneGroup({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Group orientation="horizontal" className={cx("min-h-0 flex-1", className)}>
      {children}
    </Group>
  );
}

type PanelProps = ComponentProps<typeof Panel>;

/** A pane; `fixed` keeps its pixel width when the window resizes. */
export function Pane({ fixed, ...rest }: PanelProps & { fixed?: boolean }) {
  return <Panel groupResizeBehavior={fixed ? "preserve-pixel-size" : undefined} {...rest} />;
}

/** 1px hairline splitter that turns copper while hovered or dragged. */
export function PaneHandle() {
  return (
    <Separator className="w-px bg-line outline-none transition-colors hover:bg-accent data-[separator=active]:bg-accent" />
  );
}
