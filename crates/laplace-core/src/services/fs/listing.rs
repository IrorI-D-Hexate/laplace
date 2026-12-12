use crate::core::errors::{Error, Result};
use crate::models::file_entry::FileEntry;
use crate::models::path::PathRef;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SortKey {
    #[default]
    Name,
    Size,
    Modified,
    Kind,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ListOptions {
    pub show_hidden: bool,
    pub sort_key: SortKey,
    pub sort_asc: bool,
    /// Index of the first entry to return (after filtering and sorting).
    pub offset: usize,
    /// Maximum number of entries to return; `None` returns everything.
    pub limit: Option<usize>,
}

impl Default for ListOptions {
    fn default() -> Self {
        Self {
            show_hidden: false,
            sort_key: SortKey::Name,
            sort_asc: true,
            offset: 0,
            limit: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListResult {
    /// The listed directory.
    pub dir: PathRef,
    /// Its parent, `None` at the root.
    pub parent: Option<PathRef>,
    /// Path segments from the root to `dir`, for breadcrumbs.
    pub breadcrumbs: Vec<Crumb>,
    pub entries: Vec<FileEntry>,
    /// Number of entries after hidden-file filtering.
    pub total: usize,
    /// Number of hidden entries that were filtered out.
    pub hidden_count: usize,
    /// Offset for the next page, if any.
    pub next_offset: Option<usize>,
}

/// One breadcrumb segment. Built from `Path::ancestors`, so it works for
/// non-UTF-8 paths that the front end cannot split itself.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Crumb {
    pub name: String,
    pub dir: PathRef,
}

pub fn breadcrumbs(dir: &Path) -> Vec<Crumb> {
    let mut crumbs: Vec<Crumb> = dir
        .ancestors()
        .map(|p| Crumb {
            name: p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| root_crumb_name(p)),
            dir: PathRef::from_path(p),
        })
        .collect();
    crumbs.reverse();
    crumbs
}

fn root_crumb_name(p: &Path) -> String {
    let s = p.to_string_lossy();
    // Show Windows drive roots as `C:` instead of `C:\`, while keeping `/` on Unix.
    if s.len() >= 2 && s.as_bytes()[1] == b':' {
        s.trim_end_matches(['\\', '/']).to_owned()
    } else {
        s.into_owned()
    }
}

/// Lists `dir` on a blocking thread.
pub async fn list_dir(dir: PathBuf, opts: ListOptions) -> Result<ListResult> {
    tokio::task::spawn_blocking(move || list_dir_sync(&dir, &opts))
        .await
        .map_err(|e| Error::Other(format!("listing task failed: {e}")))?
}

pub fn list_dir_sync(dir: &Path, opts: &ListOptions) -> Result<ListResult> {
    let read = fs::read_dir(dir).map_err(|e| Error::io_at(dir, e))?;

    let mut entries = Vec::new();
    let mut hidden_count = 0;
    for item in read {
        // A single unreadable entry should not hide the whole directory.
        let Ok(item) = item else { continue };
        let entry = FileEntry::from_path(&item.path());
        if entry.is_hidden && !opts.show_hidden {
            hidden_count += 1;
            continue;
        }
        entries.push(entry);
    }

    sort_entries(&mut entries, opts.sort_key, opts.sort_asc);

    let total = entries.len();
    let start = opts.offset.min(total);
    let end = opts
        .limit
        .map(|l| start.saturating_add(l).min(total))
        .unwrap_or(total);
    let next_offset = (end < total).then_some(end);
    let entries = if start == 0 && end == total {
        entries
    } else {
        entries.drain(start..end).collect()
    };

    Ok(ListResult {
        dir: PathRef::from_path(dir),
        parent: dir.parent().map(PathRef::from_path),
        breadcrumbs: breadcrumbs(dir),
        entries,
        total,
        hidden_count,
        next_offset,
    })
}

/// Directories (including links to directories) first, then by `key`.
/// The direction only affects the key comparison, never the dirs-first rule.
pub fn sort_entries(entries: &mut [FileEntry], key: SortKey, asc: bool) {
    entries.sort_by(|a, b| {
        b.is_dir_like().cmp(&a.is_dir_like()).then_with(|| {
            let ord = match key {
                SortKey::Name => Ordering::Equal,
                SortKey::Size => a.size.cmp(&b.size),
                SortKey::Modified => a.modified.cmp(&b.modified),
                SortKey::Kind => a.extension.cmp(&b.extension),
            }
            .then_with(|| compare_names(&a.name, &b.name));
            if asc {
                ord
            } else {
                ord.reverse()
            }
        })
    });
}

/// Case-insensitive comparison with a case-sensitive tie-breaker, so that
/// `Makefile` and `makefile` (both allowed on Linux) have a stable order.
pub fn compare_names(a: &str, b: &str) -> Ordering {
    a.to_lowercase()
        .cmp(&b.to_lowercase())
        .then_with(|| a.cmp(b))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn breadcrumbs_go_from_root_to_dir() {
        let c = breadcrumbs(Path::new("/home/user/ダウンロード"));
        let names: Vec<_> = c.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["/", "home", "user", "ダウンロード"]);
        assert_eq!(c[2].dir.path, "/home/user");
    }

    #[cfg(windows)]
    #[test]
    fn breadcrumbs_go_from_drive_root_to_dir() {
        let c = breadcrumbs(Path::new(r"C:\Users\user\ダウンロード"));
        let names: Vec<_> = c.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["C:", "Users", "user", "ダウンロード"]);
        assert_eq!(c[0].dir.path, r"C:\");
        assert_eq!(c[2].dir.path, r"C:\Users\user");
    }

    #[test]
    fn compare_names_breaks_case_ties_deterministically() {
        let mut names = ["makefile", "Makefile", "README.md", "readme.md", "b"];
        names.sort_by(|a, b| compare_names(a, b));
        assert_eq!(
            names,
            ["b", "Makefile", "makefile", "README.md", "readme.md"]
        );
    }
}
