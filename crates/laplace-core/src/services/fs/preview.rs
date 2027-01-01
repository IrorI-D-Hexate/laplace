//! Safe file previews.
//!
//! Never trusts `metadata().len()`: files under `/proc` report 0 bytes but can
//! stream data, and FIFOs / devices would block or never end. Reads are always
//! capped with [`Read::take`].

use crate::core::errors::{Error, Result};
use crate::models::file_entry::{FileEntry, FileKind};
use serde::Serialize;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

/// Default cap for text previews.
pub const DEFAULT_MAX_BYTES: usize = 512 * 1024;
/// Hard cap regardless of what the caller asks for.
pub const HARD_MAX_BYTES: usize = 4 * 1024 * 1024;
/// How many leading bytes are inspected for NUL to decide "binary".
const SNIFF_BYTES: usize = 8 * 1024;

const IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "svg",
];

/// Virtual file systems whose regular files are not real files.
const PSEUDO_FS_ROOTS: &[&str] = &["/proc", "/sys"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum PreviewContent {
    /// UTF-8 text. `lossy` is set when invalid sequences were replaced.
    Text {
        text: String,
        truncated: bool,
        lossy: bool,
    },
    /// An image the front end can load via the asset protocol.
    Image {
        mime: &'static str,
    },
    Binary,
    Directory {
        child_count: Option<usize>,
    },
    Empty,
    /// Not previewed on purpose (FIFO, device, socket, broken link, pseudo FS).
    Unavailable {
        reason: String,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub entry: FileEntry,
    pub content: PreviewContent,
}

pub async fn read_preview(path: PathBuf, max_bytes: usize) -> Result<Preview> {
    tokio::task::spawn_blocking(move || read_preview_sync(&path, max_bytes))
        .await
        .map_err(|e| Error::Other(format!("preview task failed: {e}")))?
}

pub fn read_preview_sync(path: &Path, max_bytes: usize) -> Result<Preview> {
    // Surface "not found" / "permission denied" as errors rather than an entry.
    fs::symlink_metadata(path).map_err(|e| Error::io_at(path, e))?;
    let entry = FileEntry::from_path(path);
    let content = content_for(path, &entry, max_bytes.clamp(1, HARD_MAX_BYTES))?;
    Ok(Preview { entry, content })
}

fn content_for(path: &Path, entry: &FileEntry, max_bytes: usize) -> Result<PreviewContent> {
    if entry.is_broken_link {
        return Ok(unavailable("broken symbolic link"));
    }
    let kind = entry.target_kind.unwrap_or(entry.kind);
    if kind == FileKind::Dir {
        let child_count = fs::read_dir(path).ok().map(|r| r.count());
        return Ok(PreviewContent::Directory { child_count });
    }
    if kind.is_special() {
        return Ok(unavailable(match kind {
            FileKind::Fifo => "named pipe (FIFO)",
            FileKind::Device => "device file",
            FileKind::Socket => "socket",
            _ => "special file",
        }));
    }
    if is_in_pseudo_fs(path) {
        return Ok(unavailable("virtual file system (/proc, /sys)"));
    }
    if let Some(mime) = entry.extension.as_deref().and_then(image_mime) {
        return Ok(PreviewContent::Image { mime });
    }
    if entry.size == 0 {
        return Ok(PreviewContent::Empty);
    }

    let file = open_regular(path)?;
    let mut buf = Vec::with_capacity(max_bytes.min(entry.size as usize) + 1);
    file.take(max_bytes as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(|e| Error::io_at(path, e))?;
    let truncated = buf.len() > max_bytes;
    buf.truncate(max_bytes);

    if buf.is_empty() {
        return Ok(PreviewContent::Empty);
    }
    if looks_binary(&buf) {
        return Ok(PreviewContent::Binary);
    }
    let (text, lossy) = decode_text(buf, truncated);
    Ok(PreviewContent::Text {
        text,
        truncated,
        lossy,
    })
}

fn unavailable(reason: &str) -> PreviewContent {
    PreviewContent::Unavailable {
        reason: reason.to_owned(),
    }
}

/// Opens without blocking even if the node was swapped for a FIFO after the
/// metadata check, then re-checks the type on the open descriptor.
fn open_regular(path: &Path) -> Result<File> {
    let mut opts = fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NONBLOCK);
    }
    let file = opts.open(path).map_err(|e| Error::io_at(path, e))?;
    let md = file.metadata().map_err(|e| Error::io_at(path, e))?;
    if !md.is_file() {
        return Err(Error::Other(format!(
            "{} is not a regular file",
            path.display()
        )));
    }
    Ok(file)
}

/// True for paths under the Linux pseudo file systems (`/proc`, `/sys`),
/// whose "regular" files may block or stream without end. Shared with
/// `ops` so copies never read them.
pub(crate) fn is_in_pseudo_fs(path: &Path) -> bool {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    PSEUDO_FS_ROOTS
        .iter()
        .any(|root| resolved.starts_with(root))
}

/// MIME type for image extensions shown in previews (lower-case, no dot).
pub fn image_mime(ext: &str) -> Option<&'static str> {
    if !IMAGE_EXTENSIONS.contains(&ext) {
        return None;
    }
    Some(match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        _ => return None,
    })
}

fn looks_binary(buf: &[u8]) -> bool {
    buf[..buf.len().min(SNIFF_BYTES)].contains(&0)
}

/// Decodes UTF-8. A multi-byte character cut off by truncation is dropped
/// rather than reported as invalid.
fn decode_text(mut buf: Vec<u8>, truncated: bool) -> (String, bool) {
    match String::from_utf8(buf) {
        Ok(s) => (s, false),
        Err(e) => {
            let utf8 = e.utf8_error();
            buf = e.into_bytes();
            if truncated && utf8.error_len().is_none() {
                buf.truncate(utf8.valid_up_to());
                // Safe: everything up to valid_up_to is valid UTF-8.
                return (String::from_utf8(buf).unwrap_or_default(), false);
            }
            (String::from_utf8_lossy(&buf).into_owned(), true)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn truncated_multibyte_char_is_dropped() {
        let bytes = "あい".as_bytes()[..4].to_vec(); // "あ" + 1 byte of "い"
        let (s, lossy) = decode_text(bytes, true);
        assert_eq!(s, "あ");
        assert!(!lossy);
    }

    #[test]
    fn invalid_utf8_is_lossy() {
        let (s, lossy) = decode_text(b"ok\xffok".to_vec(), false);
        assert!(lossy);
        assert!(s.contains('\u{FFFD}'));
    }
}
