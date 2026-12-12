use super::path::encode_path;
use serde::{Deserialize, Serialize};
use std::fs::{self, FileType, Metadata};
use std::path::Path;
use std::time::UNIX_EPOCH;

/// Kind of a file system node.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileKind {
    Dir,
    File,
    Symlink,
    Fifo,
    Device,
    Socket,
    Other,
}

impl FileKind {
    pub fn from_file_type(ft: FileType) -> Self {
        if ft.is_symlink() {
            return FileKind::Symlink;
        }
        if ft.is_dir() {
            return FileKind::Dir;
        }
        if ft.is_file() {
            return FileKind::File;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::FileTypeExt;
            if ft.is_fifo() {
                return FileKind::Fifo;
            }
            if ft.is_char_device() || ft.is_block_device() {
                return FileKind::Device;
            }
            if ft.is_socket() {
                return FileKind::Socket;
            }
        }
        FileKind::Other
    }

    /// True for nodes whose contents must never be read automatically.
    pub fn is_special(self) -> bool {
        matches!(
            self,
            FileKind::Fifo | FileKind::Device | FileKind::Socket | FileKind::Other
        )
    }
}

/// A single directory entry as shown in the explorer.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    /// Display name (lossy if not UTF-8).
    pub name: String,
    /// Display path (lossy if not UTF-8).
    pub path: String,
    /// Raw path bytes as base64 when `path` is lossy; see [`super::path`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_path_b64: Option<String>,
    pub kind: FileKind,
    /// For symlinks: kind of the resolved target (`None` if broken).
    pub target_kind: Option<FileKind>,
    pub is_broken_link: bool,
    /// For symlinks: the link text as returned by `readlink`.
    pub link_target: Option<String>,
    /// Starts with a dot.
    pub is_hidden: bool,
    pub readonly: bool,
    /// Unix permission bits (`st_mode & 0o7777`).
    pub mode: Option<u32>,
    /// Size in bytes (of the target for symlinks; 0 for directories).
    pub size: u64,
    /// Modification time in milliseconds since the Unix epoch.
    pub modified: Option<i64>,
    /// Lower-case extension without the dot, for files only.
    pub extension: Option<String>,
}

impl FileEntry {
    /// True if the entry can be entered like a directory (dirs and links to dirs).
    pub fn is_dir_like(&self) -> bool {
        self.kind == FileKind::Dir || self.target_kind == Some(FileKind::Dir)
    }

    /// Builds an entry from `path`, resolving symlinks. Never fails: an entry
    /// whose metadata cannot be read is reported as `Other` with zero size.
    pub fn from_path(path: &Path) -> Self {
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string_lossy().into_owned());
        let (display, raw) = encode_path(path);
        let lmd = fs::symlink_metadata(path).ok();
        let is_hidden = is_hidden_entry(path, &name, lmd.as_ref());
        let kind = lmd
            .as_ref()
            .map(|m| FileKind::from_file_type(m.file_type()))
            .unwrap_or(FileKind::Other);

        let (target_md, link_target) = if kind == FileKind::Symlink {
            (
                fs::metadata(path).ok(),
                fs::read_link(path)
                    .ok()
                    .map(|t| t.to_string_lossy().into_owned()),
            )
        } else {
            (None, None)
        };
        let is_broken_link = kind == FileKind::Symlink && target_md.is_none();
        let target_kind = target_md
            .as_ref()
            .map(|m| FileKind::from_file_type(m.file_type()));

        // Size / permissions / mtime describe what the user would open.
        let effective = target_md.as_ref().or(lmd.as_ref());
        let effective_kind = target_kind.unwrap_or(kind);
        let size = match (effective, effective_kind) {
            (Some(m), FileKind::File) => m.len(),
            _ => 0,
        };
        let extension = if effective_kind == FileKind::File {
            extension_of(&name)
        } else {
            None
        };

        FileEntry {
            name,
            path: display,
            raw_path_b64: raw,
            kind,
            target_kind,
            is_broken_link,
            link_target,
            is_hidden,
            readonly: effective
                .map(|m| m.permissions().readonly())
                .unwrap_or(false),
            mode: effective.and_then(mode_of),
            size,
            modified: effective.and_then(modified_ms),
            extension,
        }
    }
}

fn is_hidden_entry(path: &Path, name: &str, lmd: Option<&Metadata>) -> bool {
    if name.starts_with('.') {
        return true;
    }
    #[cfg(windows)]
    if path.parent().is_some() {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        if lmd.is_some_and(|m| (m.file_attributes() & FILE_ATTRIBUTE_HIDDEN) != 0) {
            return true;
        }
    }
    #[cfg(not(windows))]
    let _ = (path, lmd);
    false
}

fn extension_of(name: &str) -> Option<String> {
    let trimmed = name.strip_prefix('.').unwrap_or(name);
    let (_, ext) = trimmed.rsplit_once('.')?;
    (!ext.is_empty()).then(|| ext.to_lowercase())
}

#[cfg(unix)]
fn mode_of(md: &Metadata) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    Some(md.permissions().mode() & 0o7777)
}

#[cfg(not(unix))]
fn mode_of(_md: &Metadata) -> Option<u32> {
    None
}

fn modified_ms(md: &Metadata) -> Option<i64> {
    let t = md.modified().ok()?;
    match t.duration_since(UNIX_EPOCH) {
        Ok(d) => i64::try_from(d.as_millis()).ok(),
        Err(e) => i64::try_from(e.duration().as_millis()).ok().map(|v| -v),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extension_rules() {
        assert_eq!(extension_of("a.TXT").as_deref(), Some("txt"));
        assert_eq!(extension_of("archive.tar.gz").as_deref(), Some("gz"));
        assert_eq!(extension_of(".bashrc"), None);
        assert_eq!(extension_of(".config.toml").as_deref(), Some("toml"));
        assert_eq!(extension_of("Makefile"), None);
        assert_eq!(extension_of("trailing."), None);
    }
}
