import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  FolderSymlink,
  Link2Off,
  Cable,
  Cpu,
  type LucideIcon,
} from "lucide-react";
import { isDirLike, type FileEntry } from "../../lib/ipc";

const BY_EXT: [LucideIcon, string[]][] = [
  [FileImage, ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "svg", "heic", "tiff", "psd"]],
  [FileVideo, ["mp4", "mkv", "webm", "mov", "avi", "m4v"]],
  [FileAudio, ["mp3", "flac", "wav", "ogg", "opus", "m4a", "aac"]],
  [FileArchive, ["zip", "tar", "gz", "xz", "zst", "bz2", "7z", "rar", "deb", "rpm", "appimage", "iso"]],
  [FileSpreadsheet, ["csv", "tsv", "xls", "xlsx", "ods"]],
  [FileText, ["txt", "md", "markdown", "pdf", "doc", "docx", "odt", "rtf", "log", "org"]],
  [
    FileCode,
    ["rs", "ts", "tsx", "js", "jsx", "json", "toml", "yaml", "yml", "py", "go", "c", "h", "cpp", "hpp", "java",
     "kt", "swift", "rb", "php", "sh", "bash", "zsh", "fish", "lua", "html", "css", "scss", "xml", "sql", "nix",
     "vue", "svelte", "cs", "zig", "hs", "ex", "exs", "dart"],
  ],
];

const EXT_ICON = new Map<string, LucideIcon>(BY_EXT.flatMap(([icon, exts]) => exts.map((e) => [e, icon] as const)));

export function iconFor(e: FileEntry): { Icon: LucideIcon; tone: string } {
  if (e.isBrokenLink) return { Icon: Link2Off, tone: "text-danger" };
  if (isDirLike(e)) return { Icon: e.kind === "symlink" ? FolderSymlink : Folder, tone: "text-accent" };
  if (e.kind === "fifo" || e.kind === "socket") return { Icon: Cable, tone: "text-fg-muted" };
  if (e.kind === "device") return { Icon: Cpu, tone: "text-fg-muted" };
  const Icon = (e.extension && EXT_ICON.get(e.extension)) || File;
  return { Icon, tone: "text-fg-secondary" };
}

export function FileIcon({ entry, size = 15 }: { entry: FileEntry; size?: number }) {
  const { Icon, tone } = iconFor(entry);
  return <Icon size={size} strokeWidth={size > 24 ? 1.25 : 2} className={`shrink-0 ${tone}`} />;
}
