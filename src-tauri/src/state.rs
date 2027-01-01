use crate::transfers::TransferRegistry;
use laplace_core::models::path::PathRef;
use laplace_core::services::fs::watcher::DirWatcher;
use laplace_core::services::journal::Journal;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

/// Event emitted when the watched directory changes. Payload: [`PathRef`].
pub const DIR_CHANGED_EVENT: &str = "fs://dir-changed";

/// Application state shared by commands.
pub struct AppState {
    pub watcher: DirWatcher,
    /// In-memory operation journal (Undo). `Arc` so blocking tasks can own it.
    pub journal: Arc<Journal>,
    /// Running copy / move jobs and their cancel flags.
    pub transfers: Arc<TransferRegistry>,
}

impl AppState {
    pub fn new(app: AppHandle) -> Self {
        let watcher = DirWatcher::new(move |dir| {
            if let Err(e) = app.emit(DIR_CHANGED_EVENT, PathRef::from_path(dir)) {
                tracing::warn!("failed to emit {DIR_CHANGED_EVENT}: {e}");
            }
        });
        Self {
            watcher,
            journal: Arc::new(Journal::default()),
            transfers: Arc::new(TransferRegistry::default()),
        }
    }
}
