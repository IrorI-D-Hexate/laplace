//! Operation journal with safe Undo.
//!
//! Every successful create / rename / copy / move / trash is recorded as a
//! [`JournalEntry`] holding the [`ReversibleOp`]s needed to roll it back.
//! In `v0.3.0` the journal is an in-process ring buffer (no persistence;
//! `journal.jsonl` arrives in `v0.4.0`).
//!
//! Undo never destroys data:
//! - `Moved { from, to }` is reverted only if `to` still exists and `from` is
//!   free; otherwise [`Error::UndoUnavailable`].
//! - `Created { path }` is reverted by sending `path` to the trash (never
//!   `remove_file` / `remove_dir_all`). A path that is already gone counts as
//!   reverted.
//! - `Trashed { original, .. }` is reverted by restoring from the trash,
//!   refusing if `original` is occupied.

use crate::core::errors::{Error, Result};
use crate::models::path::PathRef;
use crate::services::fs::ops::{exists_no_follow, is_case_variant, move_path};
use crate::services::fs::trash::{TrashBackend, TrashedItem};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

/// Default number of entries kept in memory.
pub const DEFAULT_JOURNAL_CAPACITY: usize = 200;

/// Who performed an operation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActorKind {
    User,
    Agent,
}

/// One undoable step.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReversibleOp {
    /// `path` was created (new file / folder, or a copy).
    Created { path: PathBuf },
    /// `from` was renamed or moved to `to`.
    Moved { from: PathBuf, to: PathBuf },
    /// `original` was sent to the trash (`trash_id` from [`TrashedItem::id`]).
    Trashed {
        original: PathBuf,
        trash_id: Option<PathBuf>,
    },
}

impl ReversibleOp {
    fn summary(&self) -> ReversibleOpSummary {
        match self {
            ReversibleOp::Created { path } => ReversibleOpSummary::Created {
                path: PathRef::from_path(path),
            },
            ReversibleOp::Moved { from, to } => ReversibleOpSummary::Moved {
                from: PathRef::from_path(from),
                to: PathRef::from_path(to),
            },
            ReversibleOp::Trashed { original, .. } => ReversibleOpSummary::Trashed {
                original: PathRef::from_path(original),
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JournalEntry {
    pub id: u64,
    /// Milliseconds since the Unix epoch.
    pub timestamp_ms: i64,
    pub actor: ActorKind,
    pub summary: String,
    /// In execution order; Undo walks them in reverse.
    pub ops: Vec<ReversibleOp>,
    pub undone: bool,
}

impl JournalEntry {
    pub fn to_summary(&self) -> JournalEntrySummary {
        JournalEntrySummary {
            id: self.id,
            timestamp_ms: self.timestamp_ms,
            actor: self.actor,
            summary: self.summary.clone(),
            ops: self.ops.iter().map(ReversibleOp::summary).collect(),
            undone: self.undone,
        }
    }
}

/// IPC view of a [`ReversibleOp`]: `{ "kind": "moved", "from": PathRef, "to": PathRef }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ReversibleOpSummary {
    Created { path: PathRef },
    Moved { from: PathRef, to: PathRef },
    Trashed { original: PathRef },
}

/// IPC view of a [`JournalEntry`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalEntrySummary {
    pub id: u64,
    pub timestamp_ms: i64,
    pub actor: ActorKind,
    pub summary: String,
    pub ops: Vec<ReversibleOpSummary>,
    pub undone: bool,
}

#[derive(Debug)]
struct Inner {
    entries: VecDeque<JournalEntry>,
    next_id: u64,
    capacity: usize,
}

/// Bounded, thread-safe operation journal. Share it as `Arc<Journal>` (or in
/// Tauri state); all methods take `&self`.
#[derive(Debug)]
pub struct Journal {
    inner: Mutex<Inner>,
    /// Serializes undos so the same entry cannot be reverted twice. File
    /// I/O happens while holding this lock, never `inner`.
    undo_lock: Mutex<()>,
}

impl Default for Journal {
    fn default() -> Self {
        Self::new(DEFAULT_JOURNAL_CAPACITY)
    }
}

impl Journal {
    /// A journal keeping the `capacity` newest entries (at least 1).
    pub fn new(capacity: usize) -> Self {
        let capacity = capacity.max(1);
        Self {
            inner: Mutex::new(Inner {
                entries: VecDeque::with_capacity(capacity.min(1024)),
                next_id: 1,
                capacity,
            }),
            undo_lock: Mutex::new(()),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Records a finished operation and returns its id (ids start at 1 and
    /// increase). The oldest entry is evicted when the buffer is full.
    pub fn record(
        &self,
        actor: ActorKind,
        summary: impl Into<String>,
        ops: Vec<ReversibleOp>,
    ) -> u64 {
        let mut inner = self.lock();
        let id = inner.next_id;
        inner.next_id += 1;
        inner.entries.push_back(JournalEntry {
            id,
            timestamp_ms: now_ms(),
            actor,
            summary: summary.into(),
            ops,
            undone: false,
        });
        while inner.entries.len() > inner.capacity {
            inner.entries.pop_front();
        }
        id
    }

    /// Up to `limit` entries, newest first.
    pub fn list(&self, limit: usize) -> Vec<JournalEntrySummary> {
        self.lock()
            .entries
            .iter()
            .rev()
            .take(limit)
            .map(JournalEntry::to_summary)
            .collect()
    }

    /// A copy of the entry with `id`, if still in the buffer.
    pub fn get(&self, id: u64) -> Option<JournalEntry> {
        self.lock().entries.iter().find(|e| e.id == id).cloned()
    }

    pub fn len(&self) -> usize {
        self.lock().entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.lock().entries.is_empty()
    }

    /// Undoes the newest entry that is not undone yet (so repeated calls walk
    /// back through history). Nothing left → [`Error::UndoUnavailable`].
    pub fn undo_last(&self, trash: &dyn TrashBackend) -> Result<JournalEntrySummary> {
        let _guard = self.undo_lock.lock().unwrap_or_else(|e| e.into_inner());
        let id = self
            .lock()
            .entries
            .iter()
            .rev()
            .find(|e| !e.undone)
            .map(|e| e.id)
            .ok_or_else(|| Error::UndoUnavailable("nothing to undo".into()))?;
        self.undo_locked(id, trash)
    }

    /// Undoes a specific entry. Unknown / evicted / already undone →
    /// [`Error::UndoUnavailable`].
    ///
    /// Ops are reverted in reverse order. If one fails, the ops already
    /// reverted stay reverted, the entry keeps only the ops that still need
    /// reverting (so a retry continues where it stopped), `undone` stays
    /// `false`, and the error is returned.
    pub fn undo_entry(&self, id: u64, trash: &dyn TrashBackend) -> Result<JournalEntrySummary> {
        let _guard = self.undo_lock.lock().unwrap_or_else(|e| e.into_inner());
        self.undo_locked(id, trash)
    }

    fn undo_locked(&self, id: u64, trash: &dyn TrashBackend) -> Result<JournalEntrySummary> {
        // Snapshot the whole entry, so the real metadata can be reported even
        // if the entry is evicted while the undo runs.
        let snapshot = {
            let inner = self.lock();
            let entry = inner.entries.iter().find(|e| e.id == id).ok_or_else(|| {
                Error::UndoUnavailable(format!("journal entry {id} is not available"))
            })?;
            if entry.undone {
                return Err(Error::UndoUnavailable(format!(
                    "journal entry {id} was already undone"
                )));
            }
            entry.clone()
        };
        let ops = &snapshot.ops;

        let mut remaining = ops.len();
        let mut failure = None;
        for op in ops.iter().rev() {
            if let Err(e) = undo_op(op, trash) {
                failure = Some(e);
                break;
            }
            remaining -= 1;
        }

        let mut inner = self.lock();
        let entry = inner.entries.iter_mut().find(|e| e.id == id);
        match failure {
            None => match entry {
                Some(entry) => {
                    entry.undone = true;
                    Ok(entry.to_summary())
                }
                // Evicted while undoing: report the real entry as undone.
                None => {
                    let mut entry = snapshot.clone();
                    entry.undone = true;
                    Ok(entry.to_summary())
                }
            },
            Some(err) => {
                if let Some(entry) = entry {
                    entry.ops.truncate(remaining);
                }
                Err(err)
            }
        }
    }
}

fn undo_op(op: &ReversibleOp, trash: &dyn TrashBackend) -> Result<()> {
    match op {
        ReversibleOp::Moved { from, to } => {
            if !exists_no_follow(to)? {
                return Err(Error::UndoUnavailable(format!(
                    "{} no longer exists",
                    to.display()
                )));
            }
            if fs::symlink_metadata(from).is_ok() && !is_case_variant(to, from) {
                return Err(Error::UndoUnavailable(format!(
                    "{} is occupied; refusing to overwrite it",
                    from.display()
                )));
            }
            if let Some(parent) = from.parent().filter(|p| !p.as_os_str().is_empty()) {
                if !parent.is_dir() {
                    return Err(Error::UndoUnavailable(format!(
                        "the original folder {} no longer exists",
                        parent.display()
                    )));
                }
            }
            move_path(to, from).map_err(|e| match e {
                Error::AlreadyExists(p) => Error::UndoUnavailable(format!(
                    "{} is occupied; refusing to overwrite it",
                    p.display()
                )),
                other => other,
            })
        }
        ReversibleOp::Created { path } => {
            if !exists_no_follow(path)? {
                // Already gone (NotFound only): the goal state is reached.
                return Ok(());
            }
            trash.trash(std::slice::from_ref(path)).map(|_| ())
        }
        ReversibleOp::Trashed { original, trash_id } => {
            if fs::symlink_metadata(original).is_ok() {
                return Err(Error::UndoUnavailable(format!(
                    "{} already exists; refusing to overwrite it",
                    original.display()
                )));
            }
            trash.restore(&TrashedItem {
                original: original.clone(),
                id: trash_id.clone(),
            })
        }
    }
}

/// Trashes `paths` through `trash` and returns the ops to record, for the
/// existing "move to trash" command:
///
/// ```no_run
/// # use laplace_core::services::journal::*;
/// # use laplace_core::services::fs::trash::OsTrash;
/// # fn f(journal: &Journal, paths: Vec<std::path::PathBuf>) -> laplace_core::core::errors::Result<()> {
/// let ops = trash_paths(&OsTrash, &paths)?;
/// journal.record(ActorKind::User, format!("Moved {} item(s) to the trash", paths.len()), ops);
/// # Ok(()) }
/// ```
pub fn trash_paths(trash: &dyn TrashBackend, paths: &[PathBuf]) -> Result<Vec<ReversibleOp>> {
    Ok(trash
        .trash(paths)?
        .into_iter()
        .map(|t| ReversibleOp::Trashed {
            original: t.original,
            trash_id: t.id,
        })
        .collect())
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::fs::trash::DirTrash;

    #[test]
    fn ring_buffer_evicts_oldest() {
        let j = Journal::new(3);
        let ids: Vec<u64> = (0..5)
            .map(|i| j.record(ActorKind::User, format!("op {i}"), vec![]))
            .collect();
        assert_eq!(ids, [1, 2, 3, 4, 5]);
        assert_eq!(j.len(), 3);
        let listed: Vec<u64> = j.list(10).iter().map(|e| e.id).collect();
        assert_eq!(listed, [5, 4, 3]);
        assert_eq!(j.list(1).len(), 1);
        assert!(j.get(1).is_none());
        let tmp = tempfile::tempdir().unwrap();
        let trash = DirTrash::new(tmp.path().join("t")).unwrap();
        assert_eq!(
            j.undo_entry(1, &trash).unwrap_err().code(),
            "undo_unavailable"
        );
    }

    #[test]
    fn empty_journal_has_nothing_to_undo() {
        let tmp = tempfile::tempdir().unwrap();
        let trash = DirTrash::new(tmp.path().join("t")).unwrap();
        let j = Journal::default();
        assert_eq!(j.undo_last(&trash).unwrap_err().code(), "undo_unavailable");
    }

    #[test]
    fn undo_last_walks_back_and_marks_undone() {
        let tmp = tempfile::tempdir().unwrap();
        let trash = DirTrash::new(tmp.path().join("t")).unwrap();
        let j = Journal::default();
        let a = j.record(ActorKind::User, "a", vec![]);
        let b = j.record(ActorKind::Agent, "b", vec![]);
        assert_eq!(j.undo_last(&trash).unwrap().id, b);
        assert_eq!(j.undo_last(&trash).unwrap().id, a);
        assert_eq!(j.undo_last(&trash).unwrap_err().code(), "undo_unavailable");
        assert_eq!(
            j.undo_entry(a, &trash).unwrap_err().code(),
            "undo_unavailable"
        );
        assert!(j.list(10).iter().all(|e| e.undone));
    }

    #[test]
    fn summary_serializes_camel_case_with_path_refs() {
        let j = Journal::default();
        j.record(
            ActorKind::Agent,
            "renamed",
            vec![ReversibleOp::Moved {
                from: PathBuf::from("a"),
                to: PathBuf::from("b"),
            }],
        );
        let v = serde_json::to_value(j.list(1)).unwrap();
        let e = &v[0];
        assert_eq!(e["actor"], "agent");
        assert!(e["timestampMs"].is_i64());
        assert_eq!(e["undone"], false);
        assert_eq!(e["ops"][0]["kind"], "moved");
        assert_eq!(e["ops"][0]["from"]["path"], "a");
        assert_eq!(e["ops"][0]["to"]["path"], "b");
    }

    #[test]
    fn partial_failure_keeps_remaining_ops() {
        let tmp = tempfile::tempdir().unwrap();
        let trash = DirTrash::new(tmp.path().join("t")).unwrap();
        let created = tmp.path().join("new.txt");
        fs::write(&created, b"x").unwrap();
        let j = Journal::default();
        // Executed order: moved (whose target vanished), then created.
        let id = j.record(
            ActorKind::User,
            "mixed",
            vec![
                ReversibleOp::Moved {
                    from: tmp.path().join("from"),
                    to: tmp.path().join("vanished"),
                },
                ReversibleOp::Created {
                    path: created.clone(),
                },
            ],
        );
        let err = j.undo_entry(id, &trash).unwrap_err();
        assert_eq!(err.code(), "undo_unavailable");
        // `Created` was reverted (trashed), `Moved` remains to be retried.
        assert!(!created.exists());
        let entry = j.get(id).unwrap();
        assert!(!entry.undone);
        assert_eq!(entry.ops.len(), 1);
        assert!(matches!(entry.ops[0], ReversibleOp::Moved { .. }));
    }

    /// A trash backend that floods the journal while trashing, evicting the
    /// entry that is being undone.
    struct EvictingTrash<'a> {
        journal: &'a Journal,
        inner: DirTrash,
    }

    impl TrashBackend for EvictingTrash<'_> {
        fn trash(&self, paths: &[PathBuf]) -> Result<Vec<TrashedItem>> {
            for _ in 0..3 {
                self.journal.record(ActorKind::User, "flood", vec![]);
            }
            self.inner.trash(paths)
        }
        fn restore(&self, item: &TrashedItem) -> Result<()> {
            self.inner.restore(item)
        }
    }

    /// L-5: eviction during an in-flight undo reports the real metadata.
    #[test]
    fn eviction_during_undo_reports_the_real_entry() {
        let tmp = tempfile::tempdir().unwrap();
        let created = tmp.path().join("new.txt");
        fs::write(&created, b"x").unwrap();
        let j = Journal::new(2);
        let id = j.record(
            ActorKind::Agent,
            "agent created a file",
            vec![ReversibleOp::Created {
                path: created.clone(),
            }],
        );
        let recorded_at = j.get(id).unwrap().timestamp_ms;
        let trash = EvictingTrash {
            journal: &j,
            inner: DirTrash::new(tmp.path().join("t")).unwrap(),
        };
        let s = j.undo_entry(id, &trash).unwrap();
        assert!(j.get(id).is_none(), "evicted during the undo");
        assert_eq!(s.id, id);
        assert_eq!(s.actor, ActorKind::Agent);
        assert_eq!(s.summary, "agent created a file");
        assert_eq!(s.timestamp_ms, recorded_at);
        assert!(s.undone);
        assert!(!created.exists());
    }

    /// L-1: only `NotFound` counts as "already gone" for `Created`.
    #[cfg(unix)]
    #[test]
    fn undo_created_propagates_errors_other_than_not_found() {
        let tmp = tempfile::tempdir().unwrap();
        let trash = DirTrash::new(tmp.path().join("t")).unwrap();
        let file = tmp.path().join("file.txt");
        fs::write(&file, b"f").unwrap();
        let j = Journal::default();
        // `file.txt/child` fails with ENOTDIR, not ENOENT.
        let id = j.record(
            ActorKind::User,
            "weird",
            vec![ReversibleOp::Created {
                path: file.join("child"),
            }],
        );
        let e = j.undo_entry(id, &trash).unwrap_err();
        assert_eq!(e.code(), "not_a_directory");
        assert!(!j.get(id).unwrap().undone);

        // A plain missing path is fine.
        let id = j.record(
            ActorKind::User,
            "gone",
            vec![ReversibleOp::Created {
                path: tmp.path().join("missing"),
            }],
        );
        assert!(j.undo_entry(id, &trash).unwrap().undone);
    }
}
