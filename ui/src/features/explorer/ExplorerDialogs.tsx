import { AlertTriangle, FilePlus, FolderPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/Button";
import { Dialog } from "../../components/ui/Dialog";
import { Input } from "../../components/ui/Input";
import { displayName, stemRange, uniqueName } from "../../lib/entries";
import { useExplorerStore } from "../../stores/explorer";
import { useFileOpsStore, type NewEntryKind } from "../../stores/fileOps";

const MAX_CONFLICTS_SHOWN = 6;

/** Modal dialog for creating a new folder or empty file in the current directory. */
export function NewEntryDialog() {
  const kind = useFileOpsStore((s) => s.newEntry);
  if (!kind) return null;
  return <NewEntryForm key={kind} kind={kind} />;
}

function NewEntryForm({ kind }: { kind: NewEntryKind }) {
  const closeNewEntry = useFileOpsStore((s) => s.closeNewEntry);
  const createEntry = useFileOpsStore((s) => s.createEntry);
  const isDir = kind === "dir";

  const [name, setName] = useState(() => {
    const taken = useExplorerStore.getState().entries.map((e) => e.name);
    return uniqueName(isDir ? "New Folder" : "untitled.txt", taken, isDir);
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const [start, end] = stemRange(el.value, isDir);
    el.setSelectionRange(start, end);
  }, [isDir]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    const err = await createEntry(kind, name);
    setBusy(false);
    if (err) {
      setError(err);
      inputRef.current?.focus();
    }
  };

  return (
    <Dialog
      open
      title={isDir ? "New folder" : "New file"}
      onClose={() => {
        if (!busy) closeNewEntry();
      }}
      onConfirm={() => void submit()}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={closeNewEntry}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void submit()}>
            Create
          </Button>
        </>
      }
    >
      <Input
        ref={inputRef}
        data-autofocus
        value={name}
        aria-label={isDir ? "Folder name" : "File name"}
        aria-invalid={error ? true : undefined}
        autoComplete="off"
        leading={isDir ? <FolderPlus size={14} /> : <FilePlus size={14} />}
        onChange={(e) => {
          setName(e.target.value);
          if (error) setError(null);
        }}
      />
      {error && (
        <p role="alert" className="mt-2 text-[length:var(--font-size-small)] text-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}

/** Modal dialog shown when paste, internal D&D, or external OS drop hits existing names. */
export function ConflictDialog() {
  const conflict = useFileOpsStore((s) => s.conflict);
  const resolveConflict = useFileOpsStore((s) => s.resolveConflict);

  if (!conflict) return null;

  const { report, mode, destLabel } = conflict;
  const conflicts = report.conflicts;
  const total = conflicts.length;
  const first = conflicts[0];
  const shown = conflicts.slice(0, MAX_CONFLICTS_SHOWN);
  const remaining = total - shown.length;
  const verb = mode === "move" ? "Moving" : "Copying";

  return (
    <Dialog
      open
      className="w-[480px]"
      title={
        <span className="flex items-center gap-2 tabular-nums">
          <AlertTriangle size={16} className="shrink-0 text-accent" />
          <span className="min-w-0 truncate">
            {total === 1 && first
              ? `"${displayName(first)}" already exists in "${destLabel}"`
              : `${total.toLocaleString()} conflicting items in "${destLabel}"`}
          </span>
        </span>
      }
      onClose={() => resolveConflict(null)}
      footer={
        <>
          <Button variant="ghost" onClick={() => resolveConflict(null)}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={() => resolveConflict("skip")}>
            Skip
          </Button>
          <Button variant="primary" data-autofocus onClick={() => resolveConflict("keep_both")}>
            Keep both
          </Button>
          <Button variant="danger" className="border border-line" onClick={() => resolveConflict("overwrite")}>
            Overwrite
          </Button>
        </>
      }
    >
      <p className="text-[length:var(--font-size-small)] text-fg-secondary">
        {verb} into <span className="font-medium text-fg">{destLabel}</span> found{" "}
        <span className="tabular-nums">{total === 1 ? "an item" : `${total.toLocaleString()} items`}</span> with the same
        name. Choosing <span className="font-medium text-fg">Overwrite</span> moves replaced items to the OS Trash first
        so the operation can be undone.
      </p>
      {shown.length > 0 && (
        <ul className="mt-3 flex max-h-40 flex-col gap-1 overflow-y-auto rounded-[var(--radius-control)] border border-line bg-subtle px-3 py-2">
          {shown.map((p, i) => (
            <li key={`${p.rawPathB64 ?? p.path}:${i}`} title={p.path} className="truncate font-mono text-[11.5px] text-fg">
              {displayName(p)}
            </li>
          ))}
          {remaining > 0 && (
            <li className="pt-0.5 text-[length:var(--font-size-small)] tabular-nums text-fg-muted">
              …and {remaining.toLocaleString()} more
            </li>
          )}
        </ul>
      )}
    </Dialog>
  );
}
