import {
  Clock,
  Download,
  FileText,
  Film,
  Folder,
  HardDrive,
  House,
  Image,
  Monitor,
  Music,
  Network,
  Server,
  Star,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import { pathKey } from "../../lib/entries";
import type { PathRef, PlaceKind } from "../../lib/ipc";
import { useExplorerStore } from "../../stores/explorer";
import { placeDropId, useDropActive } from "./dnd";

const PLACE_ICONS: Record<PlaceKind, LucideIcon> = {
  home: House,
  desktop: Monitor,
  documents: FileText,
  downloads: Download,
  pictures: Image,
  music: Music,
  videos: Film,
  root: Server,
  volume: HardDrive,
  network: Network,
};

const baseName = (p: PathRef) => p.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p.path;

export function Sidebar() {
  const s = useExplorerStore();
  const current = s.view === "dir" && s.cwd ? pathKey(s.cwd) : null;
  const isCurrent = (p: PathRef) => current === pathKey(p);

  return (
    <aside className="flex h-full flex-col gap-5 overflow-y-auto bg-panel px-2 py-3">
      <Section title="Places">
        {(s.places?.user ?? []).map((p) => (
          <Item
            key={pathKey(p)}
            icon={PLACE_ICONS[p.kind]}
            label={p.label}
            title={p.path}
            active={isCurrent(p)}
            dropId={placeDropId(p, "user")}
            onClick={() => void s.navigate(p)}
          />
        ))}
        <Item icon={Trash2} label="Trash" active={s.view === "trash"} onClick={() => void s.openTrash()} />
      </Section>

      <Section title="Favorites">
        {s.favorites.length === 0 && <Empty>Star a folder to pin it here.</Empty>}
        {s.favorites.map((f) => (
          <Item
            key={pathKey(f)}
            icon={Star}
            label={baseName(f)}
            title={f.path}
            active={isCurrent(f)}
            dropId={placeDropId(f, "fav")}
            onClick={() => void s.navigate(f)}
            onRemove={() => s.toggleFavorite(f)}
          />
        ))}
      </Section>

      <Section title="Recent">
        {s.recent.length === 0 && <Empty>No recent folders.</Empty>}
        {s.recent.map((r) => (
          <Item
            key={pathKey(r)}
            icon={Clock}
            label={baseName(r)}
            title={r.path}
            active={isCurrent(r)}
            dropId={placeDropId(r, "recent")}
            onClick={() => void s.navigate(r)}
          />
        ))}
      </Section>

      {!!s.places?.volumes.length && (
        <Section title="Devices">
          {s.places.volumes.map((v) => (
            <Item
              key={pathKey(v)}
              icon={PLACE_ICONS[v.kind] ?? Folder}
              label={v.label}
              title={v.path}
              active={isCurrent(v)}
              dropId={placeDropId(v, "vol")}
              onClick={() => void s.navigate(v)}
            />
          ))}
        </Section>
      )}
    </aside>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 px-2 text-[length:var(--font-size-micro)] font-medium text-fg-muted">{title}</h2>
      <div className="flex flex-col gap-0.5">{children}</div>
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-2 py-1 text-[length:var(--font-size-small)] text-fg-muted">{children}</p>;
}

function Item(props: {
  icon: LucideIcon;
  label: string;
  title?: string;
  active?: boolean;
  dropId?: string;
  onClick: () => void;
  onRemove?: () => void;
}) {
  const { icon: Icon, label, title, active, dropId, onClick, onRemove } = props;
  const dropActive = useDropActive(dropId);
  return (
    <div
      data-drop-id={dropId}
      className={cx(
        "group flex h-[var(--sidebar-row-height)] items-center gap-2 rounded-[var(--radius-control)] px-2",
        dropActive
          ? "bg-accent-surface text-accent-strong outline outline-1 -outline-offset-1 outline-accent"
          : active
            ? "bg-accent-surface text-accent-strong"
            : "text-fg hover:bg-hover",
      )}
    >
      <button type="button" title={title ?? label} onClick={onClick} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        <Icon size={15} className={`shrink-0 ${active || dropActive ? "" : "text-fg-secondary"}`} />
        <span className="truncate">{label}</span>
      </button>
      {onRemove && (
        <button
          type="button"
          title="Remove from favorites"
          onClick={onRemove}
          className="hidden size-5 items-center justify-center rounded-[4px] text-fg-muted hover:bg-subtle hover:text-fg group-hover:flex"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}
