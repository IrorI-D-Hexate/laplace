//! Application-level commands.

use laplace_core::models::path::PathRef;
use std::path::PathBuf;

/// Directory passed on the command line (`laplace /some/dir`, or `%F` from the
/// desktop entry when Laplace opens a folder), if any. A file argument opens
/// its parent directory.
#[tauri::command]
pub fn app_get_launch_dir() -> Option<PathRef> {
    std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .find(|p| !p.as_os_str().to_string_lossy().starts_with('-'))
        .and_then(|p| {
            let p = std::fs::canonicalize(&p).ok()?;
            if p.is_dir() {
                Some(p)
            } else {
                p.parent().map(PathBuf::from)
            }
        })
        .map(|p| PathRef::from_path(&p))
}
