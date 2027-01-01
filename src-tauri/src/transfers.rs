//! Host-side helpers for file operations: the transfer cancel registry,
//! progress throttling and the human-readable journal summaries.
//!
//! Kept free of Tauri types so it can be unit-tested on every OS.

use laplace_core::services::fs::ops::{TransferMode, TransferOutcome};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

// ---------------------------------------------------------------------------
// Cancel registry
// ---------------------------------------------------------------------------

/// Running transfer jobs and their cancel flags.
#[derive(Debug)]
pub struct TransferRegistry {
    next_id: AtomicU64,
    cancels: Mutex<HashMap<u64, Arc<AtomicBool>>>,
}

impl Default for TransferRegistry {
    fn default() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            cancels: Mutex::new(HashMap::new()),
        }
    }
}

impl TransferRegistry {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<u64, Arc<AtomicBool>>> {
        self.cancels.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Allocates a job id and registers its cancel flag. The registration is
    /// removed when the returned guard is dropped (success, error or panic).
    pub fn begin(self: &Arc<Self>) -> TransferJob {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let cancel = Arc::new(AtomicBool::new(false));
        self.lock().insert(id, cancel.clone());
        TransferJob {
            id,
            cancel,
            registry: Arc::clone(self),
        }
    }

    /// Requests cancellation. Unknown (or already finished) ids are ignored;
    /// returns whether a running job was found.
    pub fn cancel(&self, id: u64) -> bool {
        match self.lock().get(&id) {
            Some(flag) => {
                flag.store(true, Ordering::Relaxed);
                true
            }
            None => false,
        }
    }

    /// Number of running jobs.
    pub fn running(&self) -> usize {
        self.lock().len()
    }
}

/// A registered job; unregisters itself on drop.
#[derive(Debug)]
pub struct TransferJob {
    id: u64,
    cancel: Arc<AtomicBool>,
    registry: Arc<TransferRegistry>,
}

impl TransferJob {
    pub fn id(&self) -> u64 {
        self.id
    }

    pub fn cancel_flag(&self) -> &AtomicBool {
        &self.cancel
    }
}

impl Drop for TransferJob {
    fn drop(&mut self) {
        self.registry.lock().remove(&self.id);
    }
}

// ---------------------------------------------------------------------------
// Progress throttling
// ---------------------------------------------------------------------------

/// Minimum spacing between progress messages (≈ 20 per second).
pub const PROGRESS_INTERVAL: Duration = Duration::from_millis(50);

/// Lets through at most one message per interval, plus every final one.
#[derive(Debug)]
pub struct ProgressThrottle {
    interval: Duration,
    last: Option<Instant>,
}

impl ProgressThrottle {
    pub fn new(interval: Duration) -> Self {
        Self {
            interval,
            last: None,
        }
    }

    pub fn should_send(&mut self, now: Instant, finished: bool) -> bool {
        let due = self
            .last
            .is_none_or(|last| now.saturating_duration_since(last) >= self.interval);
        if finished || due {
            self.last = Some(now);
            true
        } else {
            false
        }
    }
}

// ---------------------------------------------------------------------------
// Journal summaries
// ---------------------------------------------------------------------------

/// Display name of a path (its last component, or the whole path for roots).
pub fn display_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

/// `"a.txt"` for one item, `3 items` otherwise.
fn items_phrase(names: &[String]) -> String {
    match names {
        [one] => format!("\"{one}\""),
        _ => format!("{} items", names.len()),
    }
}

pub fn create_summary(is_dir: bool, name: &str) -> String {
    let what = if is_dir { "folder" } else { "file" };
    format!("New {what} \"{name}\"")
}

pub fn rename_summary(old: &str, new: &str) -> String {
    format!("Rename \"{old}\" → \"{new}\"")
}

pub fn trash_summary(names: &[String]) -> String {
    format!("Move {} to Trash", items_phrase(names))
}

/// E.g. `Copy 3 items to "Docs"`, `Move "a.txt" to "Docs" (incomplete)`.
pub fn transfer_summary(
    mode: TransferMode,
    outcome: &TransferOutcome,
    dest_dir: &Path,
    incomplete: bool,
) -> String {
    let verb = match mode {
        TransferMode::Copy => "Copy",
        TransferMode::Move => "Move",
    };
    let names: Vec<String> = outcome
        .created
        .iter()
        .chain(outcome.moved.iter().map(|(_, to)| to))
        .map(|p| display_name(p))
        .collect();
    let suffix = if incomplete { " (incomplete)" } else { "" };
    if names.is_empty() && !outcome.trashed.is_empty() {
        // A failed Overwrite whose replaced entries could not be restored:
        // the only undoable effect is that they went to the trash.
        let trashed: Vec<String> = outcome
            .trashed
            .iter()
            .map(|t| display_name(&t.original))
            .collect();
        return format!("Replace {}{suffix}", items_phrase(&trashed));
    }
    format!(
        "{verb} {} to \"{}\"{suffix}",
        items_phrase(&names),
        display_name(dest_dir)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn registry_registers_cancels_and_unregisters() {
        let reg = Arc::new(TransferRegistry::default());
        let a = reg.begin();
        let b = reg.begin();
        assert_ne!(a.id(), b.id());
        assert_eq!(reg.running(), 2);

        assert!(reg.cancel(a.id()));
        assert!(a.cancel_flag().load(Ordering::Relaxed));
        assert!(!b.cancel_flag().load(Ordering::Relaxed));

        let a_id = a.id();
        drop(a);
        assert_eq!(reg.running(), 1);
        // Finished / unknown jobs: idempotent no-op.
        assert!(!reg.cancel(a_id));
        assert!(!reg.cancel(9999));
        drop(b);
        assert_eq!(reg.running(), 0);
    }

    #[test]
    fn registry_unregisters_on_panic() {
        let reg = Arc::new(TransferRegistry::default());
        let r2 = Arc::clone(&reg);
        let _ = std::thread::spawn(move || {
            let _job = r2.begin();
            panic!("boom");
        })
        .join();
        assert_eq!(reg.running(), 0);
    }

    #[test]
    fn throttle_limits_rate_but_keeps_final_message() {
        let mut t = ProgressThrottle::new(Duration::from_millis(50));
        let t0 = Instant::now();
        assert!(t.should_send(t0, false), "first message goes through");
        assert!(!t.should_send(t0 + Duration::from_millis(10), false));
        assert!(!t.should_send(t0 + Duration::from_millis(49), false));
        assert!(t.should_send(t0 + Duration::from_millis(50), false));
        assert!(
            t.should_send(t0 + Duration::from_millis(51), true),
            "final always sent"
        );
        assert!(!t.should_send(t0 + Duration::from_millis(60), false));
    }

    #[test]
    fn summaries_are_readable() {
        assert_eq!(create_summary(true, "Docs"), "New folder \"Docs\"");
        assert_eq!(create_summary(false, "a.txt"), "New file \"a.txt\"");
        assert_eq!(
            rename_summary("a.txt", "b.txt"),
            "Rename \"a.txt\" → \"b.txt\""
        );
        assert_eq!(trash_summary(&["a.txt".into()]), "Move \"a.txt\" to Trash");
        assert_eq!(
            trash_summary(&["a".into(), "b".into()]),
            "Move 2 items to Trash"
        );

        let dest = PathBuf::from("work").join("Docs");
        let outcome = TransferOutcome {
            created: vec![dest.join("a.txt"), dest.join("b.txt"), dest.join("c")],
            ..Default::default()
        };
        assert_eq!(
            transfer_summary(TransferMode::Copy, &outcome, &dest, false),
            "Copy 3 items to \"Docs\""
        );
        let outcome = TransferOutcome {
            moved: vec![(PathBuf::from("a.txt"), dest.join("a.txt"))],
            ..Default::default()
        };
        assert_eq!(
            transfer_summary(TransferMode::Move, &outcome, &dest, true),
            "Move \"a.txt\" to \"Docs\" (incomplete)"
        );
    }

    #[test]
    fn summary_of_a_failed_overwrite_names_the_trashed_entries() {
        use laplace_core::services::fs::trash::TrashedItem;
        let dest = PathBuf::from("work").join("Docs");
        let trashed = |name: &str| TrashedItem {
            original: dest.join(name),
            id: None,
        };
        let outcome = TransferOutcome {
            trashed: vec![trashed("report.txt")],
            ..Default::default()
        };
        assert_eq!(
            transfer_summary(TransferMode::Copy, &outcome, &dest, true),
            "Replace \"report.txt\" (incomplete)"
        );
        let outcome = TransferOutcome {
            trashed: vec![trashed("a"), trashed("b")],
            ..Default::default()
        };
        assert_eq!(
            transfer_summary(TransferMode::Move, &outcome, &dest, true),
            "Replace 2 items (incomplete)"
        );
    }
}
