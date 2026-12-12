import { AccountMenu } from "./AccountMenu";

/** Height of the macOS unified toolbar (matches the GPUI version). */
export const UNIFIED_TOOLBAR_HEIGHT = 36;
/** Room for the macOS traffic lights drawn over the overlay title bar. */
const TRAFFIC_LIGHTS_INSET = 76;

/**
 * macOS-only top bar. With `titleBarStyle: "Overlay"` the system draws the
 * traffic lights on top of this bar, so it doubles as the window drag area.
 * Linux keeps the native title bar and does not render this component.
 */
export function UnifiedToolbar() {
  return (
    <header
      data-tauri-drag-region
      style={{ height: UNIFIED_TOOLBAR_HEIGHT, paddingLeft: TRAFFIC_LIGHTS_INSET }}
      className="flex w-full shrink-0 items-center justify-end border-b border-border bg-bg pr-4"
    >
      {/* Interactive children must not carry data-tauri-drag-region. */}
      <AccountMenu />
    </header>
  );
}
