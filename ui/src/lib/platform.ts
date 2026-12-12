import { isTauri } from "@tauri-apps/api/core";
import { platform as osPlatform } from "@tauri-apps/plugin-os";

export type Platform = "macos" | "linux" | "windows" | "other";

function detect(): Platform {
  if (isTauri()) {
    try {
      const p = osPlatform();
      if (p === "macos" || p === "linux" || p === "windows") return p;
      return "other";
    } catch {
      // fall through to the user agent
    }
  }
  // Plain browser (e.g. `pnpm dev` without Tauri).
  const ua = navigator.userAgent;
  if (/Mac OS X|Macintosh/.test(ua)) return "macos";
  if (/Windows/.test(ua)) return "windows";
  if (/Linux|X11/.test(ua)) return "linux";
  return "other";
}

// The platform never changes at runtime, so detect once.
const current = detect();

export function usePlatform(): Platform {
  return current;
}

export const platform = current;

/** Primary modifier label for shortcuts: ⌘ on macOS, Ctrl elsewhere. */
export const modKey = current === "macos" ? "⌘" : "Ctrl";
