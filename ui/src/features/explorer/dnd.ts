import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect } from "react";
import { displayName, pathKey } from "../../lib/entries";
import { isDirLike, type FileEntry, type PathRef } from "../../lib/ipc";
import { platform } from "../../lib/platform";
import { useExplorerStore } from "../../stores/explorer";
import { registerDragCancel, useFileOpsStore, type DropTarget } from "../../stores/fileOps";

/**
 * Pointer-event drag & drop. The HTML5 Drag and Drop API is deliberately not
 * used: it is unreliable on WebKitGTK / Wayland. Drop targets are marked with
 * `data-drop-id`:
 *
 * - `row:<pathKey>`             a folder row / tile in the listing
 * - `crumb:<index>`             a PathBar breadcrumb segment
 * - `place:<section>:<pathKey>` a sidebar place / favorite / recent / device
 *
 * and resolved against the explorer store, so the DOM never carries paths.
 */

/** Pointer travel (CSS px) before a press on a row becomes a drag. */
const DRAG_THRESHOLD = 5;

export const rowDropId = (e: PathRef) => `row:${pathKey(e)}`;
export const crumbDropId = (index: number) => `crumb:${index}`;
export const placeDropId = (p: PathRef, section = "user") => `place:${section}:${pathKey(p)}`;

function resolveDropId(id: string): DropTarget | null {
  const s = useExplorerStore.getState();
  const sep = id.indexOf(":");
  const kind = id.slice(0, sep);
  const rest = id.slice(sep + 1);
  if (kind === "row") {
    const e = s.visible.find((v) => pathKey(v) === rest);
    return e && isDirLike(e) && !e.isBrokenLink ? { id, dir: e, label: e.name } : null;
  }
  if (kind === "crumb") {
    const c = s.breadcrumbs[Number(rest)];
    return c ? { id, dir: c.dir, label: c.name } : null;
  }
  if (kind === "place") {
    const subSep = rest.indexOf(":");
    const key = subSep >= 0 ? rest.slice(subSep + 1) : rest;
    const places = [...(s.places?.user ?? []), ...(s.places?.volumes ?? [])];
    const place = places.find((p) => pathKey(p) === key);
    if (place) return { id, dir: place, label: place.label };
    const other = [...s.favorites, ...s.recent].find((p) => pathKey(p) === key);
    return other ? { id, dir: other, label: displayName(other) } : null;
  }
  return null;
}

/** The drop target under a viewport point, if any. */
function hitTest(x: number, y: number): DropTarget | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop-id]");
  const id = el?.dataset.dropId;
  return id ? resolveDropId(id) : null;
}

/** Valid for an internal drag: not one of the dragged items, not their own folder. */
function validFor(target: DropTarget | null, dragged: readonly FileEntry[]): DropTarget | null {
  if (!target) return null;
  const key = pathKey(target.dir);
  const cwd = useExplorerStore.getState().cwd;
  if (cwd && pathKey(cwd) === key) return null; // drop onto own parent: no-op
  if (dragged.some((e) => pathKey(e) === key)) return null; // onto itself
  return target;
}

const isCopyModifier = (e: { ctrlKey: boolean; altKey: boolean }) => (platform === "macos" ? e.altKey : e.ctrlKey);

/** Swallows the click that the browser fires after a drag ends. */
function suppressNextClick() {
  const swallow = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener("click", swallow, true);
  window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
}

let activeDragCleanup: (() => void) | null = null;

/** Cancels any in-progress pointer drag and restores the cursor. */
export function cancelActiveDrag() {
  if (!activeDragCleanup) return;
  const fn = activeDragCleanup;
  activeDragCleanup = null;
  fn();
}

registerDragCancel(cancelActiveDrag);

/**
 * Call from `onPointerDown` on a listing row / tile. Starts a drag once the
 * pointer travels `DRAG_THRESHOLD` px with the primary button held; dragging
 * an unselected row selects it alone first. Drop = move, copy modifier =
 * copy, Escape cancels.
 */
export function beginEntryDrag(e: React.PointerEvent, index: number) {
  if (e.button !== 0 || e.pointerType === "touch") return;
  const ops = useFileOpsStore.getState();
  if (ops.renaming || useExplorerStore.getState().view !== "dir") return;

  cancelActiveDrag();

  const pointerId = e.pointerId;
  const startX = e.clientX;
  const startY = e.clientY;
  let entries: FileEntry[] | null = null;
  let cancelled = false;
  let copy = isCopyModifier(e);
  let last = { x: startX, y: startY };

  const update = () => {
    if (!entries || cancelled) return;
    const target = validFor(hitTest(last.x, last.y), entries);
    useFileOpsStore.getState().setDrag({ entries, x: last.x, y: last.y, copy, target });
    document.body.style.cursor = target ? (copy ? "copy" : "grabbing") : "no-drop";
  };

  const cleanup = () => {
    if (activeDragCleanup === abortDrag) activeDragCleanup = null;
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", onKey, true);
    window.removeEventListener("blur", onWindowBlur);
    document.body.style.cursor = "";
  };

  const abortDrag = () => {
    cancelled = true;
    cleanup();
    if (useFileOpsStore.getState().drag !== null) {
      useFileOpsStore.getState().setDrag(null);
    }
  };

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId || cancelled) return;
    if ((ev.buttons & 1) === 0) {
      abortDrag();
      return;
    }
    last = { x: ev.clientX, y: ev.clientY };
    copy = isCopyModifier(ev);
    if (!entries) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
      const s = useExplorerStore.getState();
      const entry = s.visible[index];
      if (!entry) return cleanup();
      if (!s.selected.has(pathKey(entry))) s.clickEntry(index, { shift: false, toggle: false });
      entries = useExplorerStore.getState().selectedEntries();
      if (!entries.length) return cleanup();
      useFileOpsStore.getState().closeMenu();
    }
    ev.preventDefault();
    update();
  };

  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    cleanup();
    if (!entries) return; // a plain click
    suppressNextClick();
    const drag = useFileOpsStore.getState().drag;
    useFileOpsStore.getState().setDrag(null);
    if (cancelled || !drag?.target) return;
    void useFileOpsStore.getState().transfer(drag.entries, drag.target.dir, drag.copy ? "copy" : "move", drag.target.label);
  };

  const onCancel = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    abortDrag();
  };

  const onWindowBlur = () => {
    abortDrag();
  };

  const onKey = (ev: KeyboardEvent) => {
    if (!entries || cancelled) return;
    if (ev.type === "keydown" && ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      cancelled = true;
      useFileOpsStore.getState().setDrag(null);
      document.body.style.cursor = "";
      return;
    }
    if (ev.key === "Control" || ev.key === "Alt" || ev.key === "Meta") {
      copy = isCopyModifier(ev);
      update();
    }
  };

  activeDragCleanup = abortDrag;
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("keyup", onKey, true);
  window.addEventListener("blur", onWindowBlur);
}

/** True while `id` is the highlighted drop target (internal or external drag). */
export const useDropActive = (id: string | undefined) =>
  useFileOpsStore((s) => !!id && (s.drag?.target?.id === id || s.externalDrop?.target?.id === id));

/**
 * Files dropped from the OS (Tauri webview drag-drop events) are copied into
 * the folder under the pointer, or the current folder. The paths arrive as
 * plain strings and are only wrapped as `PathRef`s, never joined.
 */
export function useExternalDrop() {
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    let disposed = false;
    let paths: string[] = [];

    const targetAt = (pos: { x: number; y: number }) => {
      // Tauri reports physical pixels; hit-testing needs CSS pixels.
      const scale = window.devicePixelRatio || 1;
      const t = hitTest(pos.x / scale, pos.y / scale);
      const cwd = useExplorerStore.getState().cwd;
      return t && cwd && pathKey(t.dir) === pathKey(cwd) ? null : t;
    };

    try {
      getCurrentWebview()
        .onDragDropEvent(({ payload }) => {
          const ops = useFileOpsStore.getState();
          const s = useExplorerStore.getState();
          const accepting = s.view === "dir" && !!s.cwd && !s.error && !ops.conflict && !ops.newEntry;
          switch (payload.type) {
            case "enter":
              paths = payload.paths;
              if (accepting && paths.length) ops.setExternalDrop({ count: paths.length, target: targetAt(payload.position) });
              break;
            case "over":
              if (accepting && paths.length) ops.setExternalDrop({ count: paths.length, target: targetAt(payload.position) });
              else if (!accepting && ops.externalDrop) ops.setExternalDrop(null);
              break;
            case "leave":
              paths = [];
              ops.setExternalDrop(null);
              break;
            case "drop": {
              const dropped = payload.paths.length ? payload.paths : paths;
              const target = targetAt(payload.position);
              paths = [];
              ops.setExternalDrop(null);
              if (!accepting || !s.cwd || !dropped.length) break;
              const dest = target?.dir ?? s.cwd;
              const label = target?.label ?? displayName(s.cwd);
              void ops.transfer(
                dropped.map((path) => ({ path })),
                dest,
                "copy",
                label,
              );
              break;
            }
          }
        })
        .then(
          (u) => {
            if (disposed) u();
            else unlisten = u;
          },
          (err: unknown) => console.warn("[laplace] external drop unavailable", err),
        );
    } catch (err) {
      console.warn("[laplace] external drop unavailable", err);
    }
    return () => {
      disposed = true;
      unlisten?.();
      useFileOpsStore.getState().setExternalDrop(null);
    };
  }, []);
}
