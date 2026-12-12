//! Watches the directory currently shown in the explorer.
//!
//! Only one directory is watched at a time and always with
//! `RecursiveMode::NonRecursive`: on Linux every watched directory costs one
//! inotify watch, and recursive watches on `$HOME` quickly exhaust
//! `fs.inotify.max_user_watches`, breaking other apps (editors, IDEs) too.

use crate::core::errors::{Error, Result};
use notify::{ErrorKind, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// Events closer together than this are reported once.
pub const DEBOUNCE: Duration = Duration::from_millis(150);

type Callback = Arc<dyn Fn(&Path) + Send + Sync>;

struct Active {
    path: PathBuf,
    // Dropping the watcher closes the channel and ends the debounce thread.
    _watcher: RecommendedWatcher,
}

/// Single-directory watcher. `callback` receives the watched directory after
/// each (debounced) burst of changes, on a background thread.
pub struct DirWatcher {
    callback: Callback,
    active: Mutex<Option<Active>>,
}

impl DirWatcher {
    pub fn new(callback: impl Fn(&Path) + Send + Sync + 'static) -> Self {
        Self {
            callback: Arc::new(callback),
            active: Mutex::new(None),
        }
    }

    /// Starts watching `dir`, replacing any previous watch.
    ///
    /// Returns [`Error::WatchLimit`] when the inotify limit is reached; the
    /// caller should fall back to manual reloads.
    pub fn watch(&self, dir: &Path) -> Result<()> {
        let mut active = self.active.lock().unwrap_or_else(|e| e.into_inner());
        if active.as_ref().is_some_and(|a| a.path == dir) {
            return Ok(());
        }
        // Release the old inotify watch before asking for a new one.
        *active = None;

        let (tx, rx) = mpsc::channel::<()>();
        let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            if res.is_ok_and(|e| is_content_change(&e.kind)) {
                let _ = tx.send(());
            }
        })
        .map_err(map_notify_error)?;
        watcher
            .watch(dir, RecursiveMode::NonRecursive)
            .map_err(map_notify_error)?;

        let cb = Arc::clone(&self.callback);
        let path = dir.to_path_buf();
        let thread_path = path.clone();
        thread::Builder::new()
            .name("laplace-dir-watch".into())
            .spawn(move || debounce_loop(rx, &thread_path, cb.as_ref()))
            .map_err(Error::Io)?;

        *active = Some(Active {
            path,
            _watcher: watcher,
        });
        Ok(())
    }

    pub fn unwatch(&self) {
        *self.active.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    pub fn current(&self) -> Option<PathBuf> {
        self.active
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|a| a.path.clone())
    }
}

fn debounce_loop(rx: mpsc::Receiver<()>, path: &Path, cb: &(dyn Fn(&Path) + Send + Sync)) {
    while rx.recv().is_ok() {
        // Swallow the rest of the burst.
        loop {
            match rx.recv_timeout(DEBOUNCE) {
                Ok(()) => continue,
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        cb(path);
    }
}

/// Only changes to the directory's contents trigger a refresh. Access events
/// (IN_OPEN / IN_CLOSE_NOWRITE) must be ignored: listing the directory opens
/// it, which would otherwise trigger another refresh, forever.
fn is_content_change(kind: &EventKind) -> bool {
    !matches!(kind, EventKind::Access(_))
}

fn map_notify_error(e: notify::Error) -> Error {
    match e.kind {
        ErrorKind::MaxFilesWatch => Error::WatchLimit(
            "inotify watch limit reached (fs.inotify.max_user_watches); reload manually".into(),
        ),
        ErrorKind::PathNotFound => e
            .paths
            .first()
            .map(|p| Error::NotFound(p.clone()))
            .unwrap_or_else(|| Error::Watch("path not found".into())),
        ErrorKind::Io(io) if io.raw_os_error() == Some(28) => {
            Error::WatchLimit("inotify watch limit reached (ENOSPC); reload manually".into())
        }
        ErrorKind::Io(io) => Error::Io(io),
        other => Error::Watch(format!("{other:?}")),
    }
}
