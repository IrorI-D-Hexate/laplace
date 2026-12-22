//! File-system IPC commands. All file access from the UI goes through here;
//! the front end gets no direct file-system permission.

use crate::state::AppState;
use crate::transfers::{
    create_summary, display_name, rename_summary, transfer_summary, trash_summary,
    ProgressThrottle, PROGRESS_INTERVAL,
};
use laplace_core::core::errors::{Error, Result};
use laplace_core::models::file_entry::FileEntry;
use laplace_core::models::path::PathRef;
use laplace_core::services::fs::listing::{self, ListOptions, ListResult};
use laplace_core::services::fs::ops::{
    self, ConflictPolicy, TransferControl, TransferMode, TransferOutcome, TransferPlanReport,
    TransferProgress,
};
use laplace_core::services::fs::places::{self, SidebarPlaces};
use laplace_core::services::fs::preview::{self, Preview, DEFAULT_MAX_BYTES};
use laplace_core::services::fs::trash::{self, OsTrash, TrashEntry};
use laplace_core::services::journal::{
    self, ActorKind, JournalEntrySummary, ReversibleOp, DEFAULT_JOURNAL_CAPACITY,
};
use std::cell::Cell;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;
use tauri::ipc::Channel;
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

/// Moves items to the trash and journals the move so it can be undone.
#[tauri::command]
pub async fn fs_trash_items(paths: Vec<PathRef>, state: State<'_, AppState>) -> Result<()> {
    let paths = to_paths(&paths)?;
    if paths.is_empty() {
        return Ok(());
    }
    let journal = Arc::clone(&state.journal);
    blocking(move || {
        let ops = journal::trash_paths(&OsTrash, &paths)?;
        let names: Vec<String> = paths.iter().map(|p| display_name(p)).collect();
        journal.record(ActorKind::User, trash_summary(&names), ops);
        Ok(())
    })
    .await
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

// ---- Create / rename ------------------------------------------------------

/// Creates the folder `parent/name` (the child path is built here, never in
/// the UI). Errors: `invalid_name`, `already_exists`, `not_found`, …
#[tauri::command]
pub async fn fs_create_dir(
    parent: PathRef,
    name: String,
    state: State<'_, AppState>,
) -> Result<FileEntry> {
    create(parent, name, true, Arc::clone(&state.journal)).await
}

/// Creates the empty file `parent/name`. Same errors as [`fs_create_dir`].
#[tauri::command]
pub async fn fs_create_file(
    parent: PathRef,
    name: String,
    state: State<'_, AppState>,
) -> Result<FileEntry> {
    create(parent, name, false, Arc::clone(&state.journal)).await
}

async fn create(
    parent: PathRef,
    name: String,
    is_dir: bool,
    journal: Arc<journal::Journal>,
) -> Result<FileEntry> {
    let parent = parent.to_path_buf()?;
    blocking(move || {
        let entry = if is_dir {
            ops::create_dir(&parent, &name)?
        } else {
            ops::create_file(&parent, &name)?
        };
        journal.record(
            ActorKind::User,
            create_summary(is_dir, &name),
            vec![ReversibleOp::Created {
                path: parent.join(&name),
            }],
        );
        Ok(entry)
    })
    .await
}

/// Renames `target` within its folder. Never overwrites (`already_exists`);
/// case-only renames are allowed.
#[tauri::command]
pub async fn fs_rename(
    target: PathRef,
    new_name: String,
    state: State<'_, AppState>,
) -> Result<FileEntry> {
    let target = target.to_path_buf()?;
    let journal = Arc::clone(&state.journal);
    blocking(move || {
        let entry = ops::rename_entry(&target, &new_name)?;
        let dst = target
            .parent()
            .map(|p| p.join(&new_name))
            .unwrap_or_else(|| PathBuf::from(&new_name));
        if dst != target {
            journal.record(
                ActorKind::User,
                rename_summary(&display_name(&target), &new_name),
                vec![ReversibleOp::Moved {
                    from: target.clone(),
                    to: dst,
                }],
            );
        }
        Ok(entry)
    })
    .await
}

// ---- Copy / move ------------------------------------------------------------

/// Side-effect-free dry run of a transfer of `sources` into `dest_dir`
/// (conflicts, resolved destinations, totals). Lets the UI show the
/// conflict list before asking for a policy.
#[tauri::command]
pub async fn fs_plan_transfer(
    sources: Vec<PathRef>,
    dest_dir: PathRef,
    mode: TransferMode,
    conflict: ConflictPolicy,
) -> Result<TransferPlanReport> {
    let sources = to_paths(&sources)?;
    let dest = dest_dir.to_path_buf()?;
    blocking(move || {
        let items = ops::batch_items_into(&sources, &dest)?;
        Ok(ops::plan_transfer(&items, mode, conflict)?.report())
    })
    .await
}

/// Copies / moves `sources` into `dest_dir`. Resolves with the job id.
///
/// The job id is allocated and its cancel flag registered before any I/O,
/// and a first progress message (`filesDone: 0`) carrying the id is sent
/// immediately, so the UI can call `fs_cancel_transfer` while this command
/// is still running. Progress is throttled to ~20 messages/s; a final
/// `finished: true` message is always sent. With `conflict: "abort"` and any
/// conflict, fails with `already_exists` before writing anything.
/// Whatever was done (also for failed / cancelled jobs) is journaled.
#[tauri::command]
pub async fn fs_transfer_items(
    sources: Vec<PathRef>,
    dest_dir: PathRef,
    mode: TransferMode,
    conflict: ConflictPolicy,
    on_progress: Channel<TransferProgress>,
    state: State<'_, AppState>,
) -> Result<u64> {
    let sources = to_paths(&sources)?;
    let dest = dest_dir.to_path_buf()?;
    let job = state.transfers.begin();
    let job_id = job.id();
    let journal = Arc::clone(&state.journal);
    let _ = on_progress.send(TransferProgress {
        job_id,
        current_name: String::new(),
        files_done: 0,
        files_total: 0,
        bytes_done: 0,
        bytes_total: 0,
        finished: false,
    });

    blocking(move || {
        let finished_sent = Cell::new(false);
        let mut throttle = ProgressThrottle::new(PROGRESS_INTERVAL);
        let mut forward = |p: &TransferProgress| {
            if throttle.should_send(Instant::now(), p.finished) {
                finished_sent.set(finished_sent.get() || p.finished);
                let _ = on_progress.send(p.clone());
            }
        };
        let mut outcome = TransferOutcome::default();
        let result = ops::batch_items_into(&sources, &dest).and_then(|items| {
            let mut ctl = TransferControl {
                job_id,
                cancel: job.cancel_flag(),
                trash: &OsTrash,
                on_progress: &mut forward,
            };
            ops::transfer_items(&items, mode, conflict, &mut ctl, &mut outcome)
        });
        if !finished_sent.get() {
            // Planning failed (e.g. `already_exists` with `abort`): the
            // executor never ran, so close the progress stream here.
            let _ = on_progress.send(TransferProgress {
                job_id,
                current_name: String::new(),
                files_done: outcome.files_done,
                files_total: 0,
                bytes_done: outcome.bytes_done,
                bytes_total: 0,
                finished: true,
            });
        }
        if !outcome.is_empty() {
            journal.record(
                ActorKind::User,
                transfer_summary(mode, &outcome, &dest, result.is_err()),
                outcome.journal_ops(),
            );
        }
        drop(job);
        result.map(|_| job_id)
    })
    .await
}

/// Requests cancellation of a running transfer. Unknown or finished job ids
/// are ignored (idempotent).
#[tauri::command]
pub fn fs_cancel_transfer(job_id: u64, state: State<'_, AppState>) -> Result<()> {
    state.transfers.cancel(job_id);
    Ok(())
}

// ---- Journal / Undo ---------------------------------------------------------

/// Undoes the newest operation that is not undone yet.
/// Errors: `undo_unavailable` (nothing to undo, or unsafe to roll back).
#[tauri::command]
pub async fn fs_undo_last(state: State<'_, AppState>) -> Result<JournalEntrySummary> {
    let journal = Arc::clone(&state.journal);
    blocking(move || journal.undo_last(&OsTrash)).await
}

/// Undoes a specific journal entry.
#[tauri::command]
pub async fn fs_undo_entry(
    entry_id: u64,
    state: State<'_, AppState>,
) -> Result<JournalEntrySummary> {
    let journal = Arc::clone(&state.journal);
    blocking(move || journal.undo_entry(entry_id, &OsTrash)).await
}

/// Newest-first journal entries; `limit` is clamped to the journal capacity.
#[tauri::command]
pub fn fs_list_journal(
    limit: usize,
    state: State<'_, AppState>,
) -> Result<Vec<JournalEntrySummary>> {
    Ok(state.journal.list(limit.min(DEFAULT_JOURNAL_CAPACITY)))
}
