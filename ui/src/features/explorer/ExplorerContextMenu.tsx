import {
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Pencil,
  RotateCw,
  Scissors,
  Trash2,
} from "lucide-react";
import { useEffect } from "react";
import { ContextMenu } from "../../components/ui/ContextMenu";
import { MenuItem, MenuSeparator } from "../../components/ui/Popover";
import { pathKey } from "../../lib/entries";
import { isDirLike, type FileEntry } from "../../lib/ipc";
import { shortcutLabel } from "../../lib/keymap";
import { useClipboardStore } from "../../stores/clipboard";
import { useExplorerStore } from "../../stores/explorer";
import { useFileOpsStore } from "../../stores/fileOps";

/** Right-click context menu for Explorer entries and the empty folder canvas. */
export function ExplorerContextMenu() {
  const menu = useFileOpsStore((s) => s.menu);
  const closeMenu = useFileOpsStore((s) => s.closeMenu);
  const visible = useExplorerStore((s) => s.visible);
  const selected = useExplorerStore((s) => s.selected);
  const showHidden = useExplorerStore((s) => s.showHidden);
  const hasClipboard = useClipboardStore((s) => s.content !== null);

  const aliveByKey = new Map(visible.map((e) => [pathKey(e), e]));
  const picked =
    menu?.target === "entries"
      ? menu.entries
        ? menu.entries.map((e) => aliveByKey.get(pathKey(e))).filter((e): e is FileEntry => e !== undefined)
        : visible.filter((e) => selected.has(pathKey(e)))
      : [];
  const open = menu !== null && (menu.target === "empty" || picked.length > 0);
  const single = picked.length === 1 ? (picked[0] ?? null) : null;
  const canPasteInto = !!single && isDirLike(single) && !single.isBrokenLink && hasClipboard;

  useEffect(() => {
    if (menu !== null && !open) closeMenu();
  }, [menu, open, closeMenu]);

  const run = (fn: () => void) => () => {
    closeMenu();
    fn();
  };

  return (
    <ContextMenu
      at={open ? menu : null}
      onClose={closeMenu}
      label={menu?.target === "entries" ? "Item actions" : "Folder actions"}
    >
      {menu?.target === "entries" ? (
        <>
          {single && (
            <>
              <MenuItem
                icon={isDirLike(single) ? FolderOpen : ExternalLink}
                label="Open"
                hint={shortcutLabel("open")}
                onSelect={run(() => useExplorerStore.getState().activate(single))}
              />
              <MenuItem
                icon={Pencil}
                label="Rename"
                hint={shortcutLabel("rename")}
                onSelect={run(() => useFileOpsStore.getState().startRename(single))}
              />
            </>
          )}
          <MenuItem
            icon={Scissors}
            label="Cut"
            hint={shortcutLabel("cut")}
            onSelect={run(() => useFileOpsStore.getState().cutSelection(picked))}
          />
          <MenuItem
            icon={Copy}
            label="Copy"
            hint={shortcutLabel("copy")}
            onSelect={run(() => useFileOpsStore.getState().copySelection(picked))}
          />
          {canPasteInto && single && (
            <MenuItem
              icon={ClipboardPaste}
              label="Paste into folder"
              onSelect={run(() => void useFileOpsStore.getState().paste(single, single.name))}
            />
          )}
          <MenuItem
            icon={ClipboardCopy}
            label={picked.length > 1 ? "Copy paths" : "Copy path"}
            onSelect={run(() => useFileOpsStore.getState().copyPaths(picked))}
          />
          <MenuSeparator />
          <MenuItem
            icon={Trash2}
            label="Move to Trash"
            danger
            hint={shortcutLabel("trash")}
            onSelect={run(() => void useExplorerStore.getState().moveSelectionToTrash(picked))}
          />
        </>
      ) : (
        <>
          <MenuItem
            icon={FolderPlus}
            label="New folder"
            hint={shortcutLabel("newFolder")}
            onSelect={run(() => useFileOpsStore.getState().openNewEntry("dir"))}
          />
          <MenuItem
            icon={FilePlus}
            label="New file"
            onSelect={run(() => useFileOpsStore.getState().openNewEntry("file"))}
          />
          <MenuItem
            icon={ClipboardPaste}
            label="Paste"
            hint={shortcutLabel("paste")}
            disabled={!hasClipboard}
            onSelect={run(() => void useFileOpsStore.getState().paste())}
          />
          <MenuSeparator />
          <MenuItem
            icon={showHidden ? EyeOff : Eye}
            label={showHidden ? "Hide hidden files" : "Show hidden files"}
            hint={shortcutLabel("toggleHidden")}
            onSelect={run(() => useExplorerStore.getState().toggleHidden())}
          />
          <MenuItem
            icon={RotateCw}
            label="Reload"
            hint={shortcutLabel("reload")}
            onSelect={run(() => void useExplorerStore.getState().reload())}
          />
        </>
      )}
    </ContextMenu>
  );
}
