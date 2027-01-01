import { platform } from "./platform";

/**
 * Explorer commands and their default bindings.
 *
 * Linux follows Nautilus/Dolphin conventions (Ctrl+H hidden files, Alt+arrows
 * history, Backspace parent, Delete to trash); macOS follows Finder
 * (⌘⇧. hidden files, ⌘[ / ⌘] history, ⌘↑ parent, ⌘⌫ to trash).
 */
export type Command =
  | "back"
  | "forward"
  | "parent"
  | "toggleHidden"
  | "search"
  | "reload"
  | "trash"
  | "selectAll"
  | "viewList"
  | "viewGrid"
  | "open"
  | "rename"
  | "newFolder"
  | "undo"
  | "copy"
  | "cut"
  | "paste";

interface Binding {
  key: string;
  mod?: boolean; // Ctrl on Linux, ⌘ on macOS
  shift?: boolean;
  alt?: boolean;
}

const LINUX: Record<Command, Binding[]> = {
  back: [{ key: "ArrowLeft", alt: true }, { key: "BrowserBack" }],
  forward: [{ key: "ArrowRight", alt: true }, { key: "BrowserForward" }],
  parent: [{ key: "ArrowUp", alt: true }, { key: "Backspace" }],
  toggleHidden: [{ key: "h", mod: true }],
  search: [{ key: "f", mod: true }],
  reload: [{ key: "F5" }, { key: "r", mod: true }],
  trash: [{ key: "Delete" }],
  selectAll: [{ key: "a", mod: true }],
  viewList: [{ key: "1", mod: true }],
  viewGrid: [{ key: "2", mod: true }],
  open: [{ key: "Enter" }],
  rename: [{ key: "F2" }],
  newFolder: [{ key: "n", mod: true, shift: true }],
  undo: [{ key: "z", mod: true }],
  copy: [{ key: "c", mod: true }],
  cut: [{ key: "x", mod: true }],
  paste: [{ key: "v", mod: true }],
};

const MACOS: Record<Command, Binding[]> = {
  back: [{ key: "[", mod: true }, { key: "ArrowLeft", mod: true }],
  forward: [{ key: "]", mod: true }, { key: "ArrowRight", mod: true }],
  parent: [{ key: "ArrowUp", mod: true }],
  toggleHidden: [{ key: ".", mod: true, shift: true }],
  search: [{ key: "f", mod: true }],
  reload: [{ key: "r", mod: true }],
  trash: [{ key: "Backspace", mod: true }],
  selectAll: [{ key: "a", mod: true }],
  viewList: [{ key: "1", mod: true }],
  viewGrid: [{ key: "2", mod: true }],
  open: [{ key: "Enter" }, { key: "ArrowDown", mod: true }],
  rename: [{ key: "F2" }],
  newFolder: [{ key: "n", mod: true, shift: true }],
  undo: [{ key: "z", mod: true }],
  copy: [{ key: "c", mod: true }],
  cut: [{ key: "x", mod: true }],
  paste: [{ key: "v", mod: true }],
};

const KEYMAP = platform === "macos" ? MACOS : LINUX;

function matches(e: KeyboardEvent, b: Binding): boolean {
  const mod = platform === "macos" ? e.metaKey : e.ctrlKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  // Shift+. produces ">" on many layouts; compare the physical key for it.
  const keyOk = key === b.key || (b.key === "." && e.code === "Period");
  return keyOk && mod === !!b.mod && e.shiftKey === !!b.shift && e.altKey === !!b.alt;
}

export function commandFor(e: KeyboardEvent): Command | null {
  for (const [cmd, bindings] of Object.entries(KEYMAP) as [Command, Binding[]][]) {
    if (bindings.some((b) => matches(e, b))) return cmd;
  }
  return null;
}

/** Display label of the first binding, e.g. "Ctrl+H" or "⌘⇧.". */
export function shortcutLabel(cmd: Command): string {
  const b = KEYMAP[cmd][0];
  if (!b) return "";
  const mac = platform === "macos";
  const keyName: Record<string, string> = mac
    ? { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Backspace: "⌫", Enter: "↩" }
    : { ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down" };
  const k = keyName[b.key] ?? (b.key.length === 1 ? b.key.toUpperCase() : b.key);
  if (mac) return `${b.mod ? "⌘" : ""}${b.alt ? "⌥" : ""}${b.shift ? "⇧" : ""}${k}`;
  return [b.mod && "Ctrl", b.alt && "Alt", b.shift && "Shift", k].filter(Boolean).join("+");
}

/** True when keyboard input should go to a text field rather than the explorer. */
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}
