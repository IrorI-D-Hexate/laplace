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
            let p = normalize_canonical(std::fs::canonicalize(&p).ok()?);
            if p.is_dir() {
                Some(p)
            } else {
                p.parent().map(PathBuf::from)
            }
        })
        .map(|p| PathRef::from_path(&p))
}

/// On Windows `fs::canonicalize` adds the `\\?\` verbatim prefix (`\\?\C:\...`),
/// which looks noisy in breadcrumbs and breaks some shell associations.
fn normalize_canonical(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    if let Some(s) = p.to_str() {
        if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{unc}"));
        }
        if let Some(rest) = s
            .strip_prefix(r"\\?\")
            .filter(|rest| rest.as_bytes().get(1) == Some(&b':'))
        {
            return PathBuf::from(rest);
        }
    }
    p
}
