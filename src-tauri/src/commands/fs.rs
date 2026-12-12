//! File-system IPC commands. All file access from the UI goes through here;
//! the front end gets no direct file-system permission.

use crate::state::AppState;
use laplace_core::core::errors::{Error, Result};
use laplace_core::models::path::PathRef;
use laplace_core::services::fs::listing::{self, ListOptions, ListResult};
use laplace_core::services::fs::places::{self, SidebarPlaces};
use laplace_core::services::fs::preview::{self, Preview, DEFAULT_MAX_BYTES};
use laplace_core::services::fs::trash::{self, TrashEntry};
use std::path::PathBuf;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

fn to_paths(refs: &[PathRef]) -> Result<Vec<PathBuf>> {
    refs.iter().map(PathRef::to_path_buf).collect()
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| Error::Other(format!("background task failed: {e}")))?
}

#[tauri::command]
pub async fn fs_list_dir(path: PathRef, options: Option<ListOptions>) -> Result<ListResult> {
    let dir = path.to_path_buf()?;
    let result = listing::list_dir(dir.clone(), options.unwrap_or_default()).await;
    match &result {
        Ok(r) => tracing::debug!(dir = %dir.display(), total = r.total, "fs_list_dir"),
        Err(e) => tracing::debug!(dir = %dir.display(), error = %e, "fs_list_dir failed"),
    }
    result
}

#[tauri::command]
pub async fn fs_read_preview(path: PathRef, max_bytes: Option<usize>) -> Result<Preview> {
    preview::read_preview(path.to_path_buf()?, max_bytes.unwrap_or(DEFAULT_MAX_BYTES)).await
}

#[tauri::command]
pub async fn fs_get_sidebar_places() -> Result<SidebarPlaces> {
    blocking(|| Ok(places::sidebar_places())).await
}

/// Watches `path` (non-recursively), replacing the previous watch.
/// Changes are reported through the `fs://dir-changed` event.
#[tauri::command]
pub fn fs_watch_dir(path: PathRef, state: State<'_, AppState>) -> Result<()> {
    state.watcher.watch(&path.to_path_buf()?)
}

#[tauri::command]
pub fn fs_unwatch_dir(state: State<'_, AppState>) {
    state.watcher.unwatch();
}

#[tauri::command]
pub async fn fs_trash_items(paths: Vec<PathRef>) -> Result<()> {
    let paths = to_paths(&paths)?;
    blocking(move || trash::move_to_trash(&paths)).await
}

#[tauri::command]
pub async fn fs_list_trash() -> Result<Vec<TrashEntry>> {
    blocking(trash::list_trash).await
}

#[tauri::command]
pub async fn fs_restore_trash(ids: Vec<PathRef>) -> Result<()> {
    let ids = to_paths(&ids)?;
    blocking(move || trash::restore(&ids)).await
}

#[tauri::command]
pub async fn fs_purge_trash(ids: Vec<PathRef>) -> Result<()> {
    let ids = to_paths(&ids)?;
    blocking(move || trash::purge(&ids)).await
}

/// Opens a file with the system default application.
#[tauri::command]
pub fn fs_open_default(path: PathRef, app: AppHandle) -> Result<()> {
    let path = path.to_path_buf()?;
    let s = path
        .to_str()
        .ok_or_else(|| Error::InvalidPath("cannot open a non UTF-8 path externally".into()))?;
    app.opener()
        .open_path(s, None::<&str>)
        .map_err(|e| Error::Other(format!("failed to open {s}: {e}")))
}
