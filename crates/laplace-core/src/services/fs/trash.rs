//! Trash support.
//!
//! On Linux the trash follows the FreeDesktop spec: files live in
//! `$XDG_DATA_HOME/Trash/files` (plus `.Trash-$UID` on other partitions) with
//! metadata in `*.trashinfo`. It is exposed as a virtual view through the
//! `trash` crate instead of opening the raw directory.
//!
//! File operations that need the trash (overwrite in
//! [`super::ops`], Undo in [`crate::services::journal`]) go through the
//! [`TrashBackend`] trait so tests and sandboxes can plug in [`DirTrash`]
//! instead of touching the real OS trash.

use crate::core::errors::{Error, Result};
use crate::models::path::PathRef;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Moves the given paths to the trash.
pub fn move_to_trash(paths: &[PathBuf]) -> Result<()> {
    if paths.is_empty() {
        return Ok(());
    }
    trash::delete_all(paths).map_err(map_trash_error)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    /// Opaque identifier (on Linux, the `.trashinfo` path), round-trip safe.
    pub id: PathRef,
    pub name: String,
    pub original_path: PathRef,
    /// Deletion time in seconds since the Unix epoch, if known.
    pub deleted_at: Option<i64>,
}

/// One path that was moved to the trash by a [`TrashBackend`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrashedItem {
    /// Where the item lived before (absolute, parent canonicalized).
    pub original: PathBuf,
    /// Backend-specific identifier of the trashed item, when it could be
    /// determined. `None` means "restore the latest item whose original path
    /// is `original`".
    pub id: Option<PathBuf>,
}

/// Abstraction over "move to trash / restore from trash".
///
/// [`OsTrash`] is the production implementation; [`DirTrash`] is a plain
/// directory used by tests (the real OS trash is unreliable on CI runners).
pub trait TrashBackend: Send + Sync {
    /// Moves `paths` to the trash and returns one [`TrashedItem`] per path,
    /// in the same order.
    fn trash(&self, paths: &[PathBuf]) -> Result<Vec<TrashedItem>>;

    /// Puts a previously trashed item back at `item.original`.
    ///
    /// Must never overwrite: if something already exists at the original
    /// location, or the item is no longer in the trash, returns
    /// [`Error::UndoUnavailable`].
    fn restore(&self, item: &TrashedItem) -> Result<()>;
}

/// The operating system trash (FreeDesktop trash / Recycle Bin / Finder).
#[derive(Debug, Clone, Copy, Default)]
pub struct OsTrash;

impl TrashBackend for OsTrash {
    fn trash(&self, paths: &[PathBuf]) -> Result<Vec<TrashedItem>> {
        if paths.is_empty() {
            return Ok(Vec::new());
        }
        imp::trash_tracked(paths)
    }

    fn restore(&self, item: &TrashedItem) -> Result<()> {
        if fs::symlink_metadata(&item.original).is_ok() {
            return Err(occupied(&item.original));
        }
        imp::restore_tracked(item)
    }
}

/// A "trash" that is just a directory: items are renamed into it and back.
///
/// Intended for tests and sandboxes. Items must live on the same file system
/// as the directory (it uses `fs::rename`).
#[derive(Debug)]
pub struct DirTrash {
    dir: PathBuf,
    counter: AtomicU64,
}

impl DirTrash {
    /// Uses `dir` (created if missing) as the trash.
    pub fn new(dir: impl Into<PathBuf>) -> Result<Self> {
        let dir = dir.into();
        fs::create_dir_all(&dir).map_err(|e| Error::io_at(&dir, e))?;
        Ok(Self {
            dir,
            counter: AtomicU64::new(0),
        })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Number of items currently in the trash directory.
    pub fn len(&self) -> usize {
        fs::read_dir(&self.dir).map(|r| r.count()).unwrap_or(0)
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl TrashBackend for DirTrash {
    fn trash(&self, paths: &[PathBuf]) -> Result<Vec<TrashedItem>> {
        let mut out = Vec::with_capacity(paths.len());
        for p in paths {
            let original = trash_original_path(p)?;
            let name = p
                .file_name()
                .ok_or_else(|| Error::InvalidPath(format!("cannot trash {}", p.display())))?;
            let n = self.counter.fetch_add(1, Ordering::Relaxed);
            let mut id_name = std::ffi::OsString::from(format!("{n}-"));
            id_name.push(name);
            let id = self.dir.join(id_name);
            fs::rename(p, &id).map_err(|e| Error::io_at(p, e))?;
            out.push(TrashedItem {
                original,
                id: Some(id),
            });
        }
        Ok(out)
    }

    fn restore(&self, item: &TrashedItem) -> Result<()> {
        let Some(id) = &item.id else {
            return Err(Error::UndoUnavailable(
                "the trashed item cannot be identified".into(),
            ));
        };
        if fs::symlink_metadata(id).is_err() {
            return Err(gone(&item.original));
        }
        if fs::symlink_metadata(&item.original).is_ok() {
            return Err(occupied(&item.original));
        }
        fs::rename(id, &item.original).map_err(|e| Error::io_at(&item.original, e))
    }
}

/// The path the `trash` crate records as "original": absolute, with the
/// parent canonicalized but the final component kept (so symlinks are not
/// resolved).
pub fn trash_original_path(path: &Path) -> Result<PathBuf> {
    let abs = std::path::absolute(path).map_err(|e| Error::io_at(path, e))?;
    let (Some(parent), Some(name)) = (abs.parent(), abs.file_name()) else {
        return Err(Error::InvalidPath(format!(
            "cannot trash {}",
            path.display()
        )));
    };
    let parent = fs::canonicalize(parent).map_err(|e| Error::io_at(parent, e))?;
    Ok(strip_verbatim(parent).join(name))
}

/// `\\?\C:\dir` → `C:\dir`, matching what the Recycle Bin reports.
#[cfg(windows)]
fn strip_verbatim(p: PathBuf) -> PathBuf {
    let stripped = p
        .to_str()
        .and_then(|s| s.strip_prefix(r"\\?\"))
        .filter(|rest| rest.as_bytes().get(1) == Some(&b':'))
        .map(PathBuf::from);
    stripped.unwrap_or(p)
}

#[cfg(not(windows))]
fn strip_verbatim(p: PathBuf) -> PathBuf {
    p
}

fn occupied(original: &Path) -> Error {
    Error::UndoUnavailable(format!(
        "{} already exists; refusing to overwrite it",
        original.display()
    ))
}

fn gone(original: &Path) -> Error {
    Error::UndoUnavailable(format!("{} is no longer in the trash", original.display()))
}

#[cfg(any(
    target_os = "windows",
    all(
        unix,
        not(target_os = "macos"),
        not(target_os = "ios"),
        not(target_os = "android")
    )
))]
mod imp {
    use super::*;
    use std::collections::HashSet;
    use std::ffi::OsString;
    use trash::os_limited;

    pub fn list_trash() -> Result<Vec<TrashEntry>> {
        let mut items: Vec<TrashEntry> = os_limited::list()
            .map_err(map_trash_error)?
            .into_iter()
            .map(|item| TrashEntry {
                id: PathRef::from_path(std::path::Path::new(&item.id)),
                name: item.name.to_string_lossy().into_owned(),
                original_path: PathRef::from_path(&item.original_path()),
                deleted_at: (item.time_deleted >= 0).then_some(item.time_deleted),
            })
            .collect();
        items.sort_by_key(|e| std::cmp::Reverse(e.deleted_at));
        Ok(items)
    }

    fn select(ids: &[PathBuf]) -> Result<Vec<trash::TrashItem>> {
        let wanted: HashSet<&std::ffi::OsStr> = ids.iter().map(|p| p.as_os_str()).collect();
        let found: Vec<_> = os_limited::list()
            .map_err(map_trash_error)?
            .into_iter()
            .filter(|i| wanted.contains(i.id.as_os_str()))
            .collect();
        if found.len() != wanted.len() {
            return Err(Error::Trash("some items are no longer in the trash".into()));
        }
        Ok(found)
    }

    pub fn restore(ids: &[PathBuf]) -> Result<()> {
        os_limited::restore_all(select(ids)?).map_err(map_trash_error)
    }

    pub fn purge(ids: &[PathBuf]) -> Result<()> {
        os_limited::purge_all(select(ids)?).map_err(map_trash_error)
    }

    /// Trashes `paths` and works out the trash id of each one by diffing the
    /// trash listing before and after. Listing failures only lose the id.
    pub fn trash_tracked(paths: &[PathBuf]) -> Result<Vec<TrashedItem>> {
        let originals = paths
            .iter()
            .map(|p| trash_original_path(p))
            .collect::<Result<Vec<_>>>()?;
        let before: Option<HashSet<OsString>> = os_limited::list()
            .ok()
            .map(|v| v.into_iter().map(|i| i.id).collect());
        trash::delete_all(paths).map_err(map_trash_error)?;
        let new_items: Vec<trash::TrashItem> = match before {
            Some(before) => os_limited::list()
                .unwrap_or_default()
                .into_iter()
                .filter(|i| !before.contains(&i.id))
                .collect(),
            None => Vec::new(),
        };
        Ok(originals
            .into_iter()
            .map(|original| {
                let exact = new_items.iter().find(|i| i.original_path() == original);
                let by_name = || {
                    let name = original.file_name()?;
                    let mut it = new_items.iter().filter(|i| i.name == name);
                    let first = it.next()?;
                    it.next().is_none().then_some(first)
                };
                let id = exact.or_else(by_name).map(|i| PathBuf::from(&i.id));
                TrashedItem { original, id }
            })
            .collect())
    }

    pub fn restore_tracked(item: &TrashedItem) -> Result<()> {
        let items = os_limited::list().map_err(map_trash_error)?;
        let found = match &item.id {
            Some(id) => items.into_iter().find(|i| Path::new(&i.id) == id),
            None => items
                .into_iter()
                .filter(|i| i.original_path() == item.original)
                .max_by_key(|i| i.time_deleted),
        };
        let Some(found) = found else {
            return Err(gone(&item.original));
        };
        os_limited::restore_all([found]).map_err(|e| match e {
            trash::Error::RestoreCollision { .. } => occupied(&item.original),
            other => map_trash_error(other),
        })
    }
}

#[cfg(not(any(
    target_os = "windows",
    all(
        unix,
        not(target_os = "macos"),
        not(target_os = "ios"),
        not(target_os = "android")
    )
)))]
mod imp {
    use super::*;

    pub fn list_trash() -> Result<Vec<TrashEntry>> {
        Err(Error::Unsupported("listing the trash"))
    }
    pub fn restore(_ids: &[PathBuf]) -> Result<()> {
        Err(Error::Unsupported("restoring from the trash"))
    }
    pub fn purge(_ids: &[PathBuf]) -> Result<()> {
        Err(Error::Unsupported("purging the trash"))
    }

    /// The trash cannot be listed here, so ids are unknown.
    pub fn trash_tracked(paths: &[PathBuf]) -> Result<Vec<TrashedItem>> {
        let originals = paths
            .iter()
            .map(|p| trash_original_path(p))
            .collect::<Result<Vec<_>>>()?;
        trash::delete_all(paths).map_err(map_trash_error)?;
        Ok(originals
            .into_iter()
            .map(|original| TrashedItem { original, id: None })
            .collect())
    }

    pub fn restore_tracked(_item: &TrashedItem) -> Result<()> {
        Err(Error::UndoUnavailable(
            "restoring from the trash is not supported on this platform; \
             use Finder's \"Put Back\""
                .into(),
        ))
    }
}

pub use imp::{list_trash, purge, restore};

fn map_trash_error(e: trash::Error) -> Error {
    Error::Trash(e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dir_trash_round_trips_and_never_overwrites() {
        let tmp = tempfile::tempdir().unwrap();
        let trash = DirTrash::new(tmp.path().join(".trash")).unwrap();
        let f = tmp.path().join("a.txt");
        fs::write(&f, b"1").unwrap();
        let items = trash.trash(std::slice::from_ref(&f)).unwrap();
        assert_eq!(items.len(), 1);
        assert!(!f.exists());
        assert_eq!(trash.len(), 1);

        // Something new now occupies the original path: restore must refuse.
        fs::write(&f, b"2").unwrap();
        let err = trash.restore(&items[0]).unwrap_err();
        assert_eq!(err.code(), "undo_unavailable");
        assert_eq!(fs::read(&f).unwrap(), b"2");

        fs::remove_file(&f).unwrap();
        trash.restore(&items[0]).unwrap();
        assert_eq!(fs::read(&f).unwrap(), b"1");
        assert!(trash.is_empty());
        // Already restored.
        assert_eq!(
            trash.restore(&items[0]).unwrap_err().code(),
            "undo_unavailable"
        );
    }
}
