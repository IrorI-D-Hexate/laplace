//! Trash support.
//!
//! On Linux the trash follows the FreeDesktop spec: files live in
//! `$XDG_DATA_HOME/Trash/files` (plus `.Trash-$UID` on other partitions) with
//! metadata in `*.trashinfo`. It is exposed as a virtual view through the
//! `trash` crate instead of opening the raw directory.

use crate::core::errors::{Error, Result};
use crate::models::path::PathRef;
use serde::Serialize;
use std::path::PathBuf;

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
}

pub use imp::{list_trash, purge, restore};

fn map_trash_error(e: trash::Error) -> Error {
    Error::Trash(e.to_string())
}
