//! File operations (`services::fs::ops`) and Undo (`services::journal`).
//!
//! All trash interaction goes through `DirTrash`, never the real OS trash.

use laplace_core::core::errors::Error;
use laplace_core::services::fs::ops::{
    batch_items_into, create_dir, create_file, execute_plan, plan_transfer, rename_entry,
    transfer_items, validate_entry_name, BatchTransferItem, ConflictPolicy, PlannedAction,
    TransferControl, TransferMode, TransferOutcome, TransferPlan, TransferProgress,
};
use laplace_core::services::fs::trash::DirTrash;
use laplace_core::services::journal::{trash_paths, ActorKind, Journal, ReversibleOp};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

struct Env {
    tmp: tempfile::TempDir,
    trash: DirTrash,
}

impl Env {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let trash = DirTrash::new(tmp.path().join(".trash")).unwrap();
        fs::create_dir(tmp.path().join("work")).unwrap();
        Self { tmp, trash }
    }

    fn root(&self) -> PathBuf {
        self.tmp.path().join("work")
    }

    fn path(&self, rel: &str) -> PathBuf {
        self.root().join(rel)
    }

    fn write(&self, rel: &str, data: &[u8]) -> PathBuf {
        let p = self.path(rel);
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&p, data).unwrap();
        p
    }

    fn mkdir(&self, rel: &str) -> PathBuf {
        let p = self.path(rel);
        fs::create_dir_all(&p).unwrap();
        p
    }

    /// Runs a transfer with a never-set cancel flag, collecting progress.
    fn transfer(
        &self,
        items: &[BatchTransferItem],
        mode: TransferMode,
        policy: ConflictPolicy,
    ) -> (
        Result<TransferPlan, Error>,
        TransferOutcome,
        Vec<TransferProgress>,
    ) {
        let cancel = AtomicBool::new(false);
        let mut events = Vec::new();
        let mut on_progress = |p: &TransferProgress| events.push(p.clone());
        let mut ctl = TransferControl {
            job_id: 1,
            cancel: &cancel,
            trash: &self.trash,
            on_progress: &mut on_progress,
        };
        let mut outcome = TransferOutcome::default();
        let r = transfer_items(items, mode, policy, &mut ctl, &mut outcome);
        (r, outcome, events)
    }

    fn transfer_into(
        &self,
        sources: &[PathBuf],
        dest: &Path,
        mode: TransferMode,
        policy: ConflictPolicy,
    ) -> (Result<TransferPlan, Error>, TransferOutcome) {
        let items = batch_items_into(sources, dest).unwrap();
        let (r, o, _) = self.transfer(&items, mode, policy);
        (r, o)
    }
}

/// Sorted names in `dir`.
fn ls(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    v.sort();
    v
}

/// Snapshot of every path under `dir` with file contents.
fn tree(dir: &Path) -> Vec<(PathBuf, Option<Vec<u8>>)> {
    let mut out = Vec::new();
    for e in fs::read_dir(dir).unwrap() {
        let p = e.unwrap().path();
        let md = fs::symlink_metadata(&p).unwrap();
        if md.is_dir() {
            out.push((p.clone(), None));
            out.extend(tree(&p));
        } else if md.is_file() {
            out.push((p.clone(), Some(fs::read(&p).unwrap())));
        } else {
            out.push((p, None));
        }
    }
    out.sort();
    out
}

fn is_case_insensitive(dir: &Path) -> bool {
    let probe = dir.join("case-probe");
    fs::write(&probe, b"").unwrap();
    let r = dir.join("CASE-PROBE").exists();
    fs::remove_file(probe).unwrap();
    r
}

// ---------------------------------------------------------------------------
// Create / rename
// ---------------------------------------------------------------------------

#[test]
fn create_dir_and_file_refuse_existing_names() {
    let env = Env::new();
    let d = create_dir(&env.root(), "folder").unwrap();
    assert_eq!(d.name, "folder");
    assert!(d.is_dir_like());
    let f = create_file(&env.root(), "a.txt").unwrap();
    assert_eq!(f.name, "a.txt");
    assert_eq!(f.size, 0);

    let e = create_dir(&env.root(), "folder").unwrap_err();
    assert!(matches!(e, Error::AlreadyExists(ref p) if p == &env.path("folder")));
    fs::write(env.path("a.txt"), b"keep").unwrap();
    let e = create_file(&env.root(), "a.txt").unwrap_err();
    assert_eq!(e.code(), "already_exists");
    assert_eq!(fs::read(env.path("a.txt")).unwrap(), b"keep");
    assert_eq!(
        create_file(&env.root(), "folder").unwrap_err().code(),
        "already_exists"
    );
    assert_eq!(
        create_dir(&env.root(), "a.txt").unwrap_err().code(),
        "already_exists"
    );
}

#[test]
fn invalid_names_are_rejected_before_touching_disk() {
    let env = Env::new();
    for bad in ["", ".", "..", "a/b", "nul\0byte"] {
        assert_eq!(
            create_file(&env.root(), bad).unwrap_err().code(),
            "invalid_name",
            "{bad:?}"
        );
        assert_eq!(
            create_dir(&env.root(), bad).unwrap_err().code(),
            "invalid_name"
        );
    }
    let f = env.write("x.txt", b"x");
    assert_eq!(
        rename_entry(&f, "../escape").unwrap_err().code(),
        "invalid_name"
    );
    assert_eq!(ls(&env.root()), ["x.txt"]);
    assert!(validate_entry_name("x (1).txt").is_ok());
}

#[cfg(windows)]
#[test]
fn windows_rules_apply_to_create_and_rename() {
    let env = Env::new();
    for bad in [
        "CON",
        "aux.txt",
        "a:b",
        "what?",
        "trailing.",
        "trailing ",
        "a\\b",
        "COM1.log",
    ] {
        assert_eq!(
            create_file(&env.root(), bad).unwrap_err().code(),
            "invalid_name",
            "{bad:?}"
        );
    }
    let f = env.write("x.txt", b"x");
    assert_eq!(rename_entry(&f, "LPT1").unwrap_err().code(), "invalid_name");
    assert!(validate_entry_name("COM10").is_ok());
}

#[test]
fn rename_never_overwrites() {
    let env = Env::new();
    let a = env.write("a.txt", b"a");
    let b = env.write("b.txt", b"b");
    let e = rename_entry(&a, "b.txt").unwrap_err();
    assert!(matches!(e, Error::AlreadyExists(ref p) if p == &b));
    assert_eq!(fs::read(&a).unwrap(), b"a");
    assert_eq!(fs::read(&b).unwrap(), b"b");

    let renamed = rename_entry(&a, "c.txt").unwrap();
    assert_eq!(renamed.name, "c.txt");
    assert_eq!(ls(&env.root()), ["b.txt", "c.txt"]);
    // Renaming to the same name is a no-op.
    assert_eq!(rename_entry(&b, "b.txt").unwrap().name, "b.txt");
    assert_eq!(
        rename_entry(&env.path("missing"), "x").unwrap_err().code(),
        "not_found"
    );
}

#[test]
fn case_only_rename() {
    let env = Env::new();
    let lower = env.write("readme.md", b"doc");
    let entry = rename_entry(&lower, "README.md").unwrap();
    assert_eq!(entry.name, "README.md");
    assert_eq!(ls(&env.root()), ["README.md"]);
    assert_eq!(fs::read(env.path("README.md")).unwrap(), b"doc");

    if is_case_insensitive(&env.root()) {
        eprintln!("skipped distinct-file check: case-insensitive file system");
        return;
    }
    // On a case-sensitive file system these are two different files.
    env.write("readme.md", b"other");
    let e = rename_entry(&env.path("readme.md"), "README.md").unwrap_err();
    assert_eq!(e.code(), "already_exists");
    assert_eq!(fs::read(env.path("README.md")).unwrap(), b"doc");
}

#[test]
fn case_only_move_via_batch_is_a_rename() {
    let env = Env::new();
    let src = env.write("notes.txt", b"n");
    let items = [BatchTransferItem {
        src: src.clone(),
        dst: env.path("NOTES.txt"),
    }];
    let (r, o, _) = env.transfer(&items, TransferMode::Move, ConflictPolicy::Abort);
    r.unwrap();
    assert_eq!(o.moved.len(), 1);
    assert_eq!(ls(&env.root()), ["NOTES.txt"]);
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

#[test]
fn folder_into_itself_is_denied_for_copy_and_move() {
    let env = Env::new();
    let dir = env.mkdir("dir");
    let child = env.mkdir("dir/child");
    env.write("dir/child/f.txt", b"f");
    let before = tree(&env.root());
    for mode in [TransferMode::Copy, TransferMode::Move] {
        for dest in [&child, &dir] {
            let items = batch_items_into(std::slice::from_ref(&dir), dest).unwrap();
            let e = plan_transfer(&items, mode, ConflictPolicy::KeepBoth).unwrap_err();
            assert!(
                matches!(e, Error::InvalidPath(ref m) if m.contains("into itself")),
                "{mode:?} into {dest:?}: {e:?}"
            );
            let (r, _) = env.transfer_into(
                std::slice::from_ref(&dir),
                dest,
                mode,
                ConflictPolicy::KeepBoth,
            );
            assert_eq!(r.unwrap_err().code(), "invalid_path");
        }
    }
    assert_eq!(tree(&env.root()), before);
}

#[test]
fn dry_run_lists_conflicts_without_side_effects() {
    let env = Env::new();
    let src_dir = env.mkdir("src");
    let a = env.write("src/a.txt", b"aaaa");
    let b = env.write("src/b.txt", b"bb");
    let sub = env.mkdir("src/sub");
    env.write("src/sub/c.txt", b"c");
    let dest = env.mkdir("dest");
    env.write("dest/a.txt", b"existing");
    env.write("dest/sub/old.txt", b"old");
    let before = tree(&env.root());

    let sources = [a.clone(), b.clone(), sub.clone()];
    let items = batch_items_into(&sources, &dest).unwrap();
    for policy in [
        ConflictPolicy::Abort,
        ConflictPolicy::Overwrite,
        ConflictPolicy::Skip,
        ConflictPolicy::KeepBoth,
    ] {
        for mode in [TransferMode::Copy, TransferMode::Move] {
            let plan = plan_transfer(&items, mode, policy).unwrap();
            assert_eq!(
                plan.conflicts,
                vec![dest.join("a.txt"), dest.join("sub")],
                "{policy:?}"
            );
            assert_eq!(
                tree(&env.root()),
                before,
                "plan must not write ({policy:?})"
            );
        }
    }
    let plan = plan_transfer(&items, TransferMode::Copy, ConflictPolicy::KeepBoth).unwrap();
    assert_eq!(plan.files_total, 3);
    assert_eq!(plan.bytes_total, 4 + 2 + 1);
    assert_eq!(plan.items[0].dst, dest.join("a (1).txt"));
    assert!(plan.items[0].renamed);
    assert_eq!(plan.items[2].dst, dest.join("sub (1)"));

    let plan = plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Skip).unwrap();
    assert_eq!(plan.files_total, 1);
    assert_eq!(plan.bytes_total, 2);
    let actions: Vec<_> = plan.items.iter().map(|i| i.action).collect();
    assert_eq!(
        actions,
        [
            PlannedAction::SkipConflict,
            PlannedAction::Transfer,
            PlannedAction::SkipConflict
        ]
    );

    // The report is IPC-friendly.
    let v = serde_json::to_value(plan.report()).unwrap();
    assert_eq!(v["policy"], "skip");
    assert_eq!(v["filesTotal"], 1);
    assert_eq!(v["items"][0]["action"], "skip_conflict");
    assert!(v["conflicts"][0]["path"]
        .as_str()
        .unwrap()
        .ends_with("a.txt"));

    // Abort refuses to execute before writing anything.
    let plan = plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Abort).unwrap();
    let cancel = AtomicBool::new(false);
    let mut sink = |_: &TransferProgress| {};
    let mut ctl = TransferControl {
        job_id: 1,
        cancel: &cancel,
        trash: &env.trash,
        on_progress: &mut sink,
    };
    let mut outcome = TransferOutcome::default();
    let e = execute_plan(&plan, &mut ctl, &mut outcome).unwrap_err();
    assert!(matches!(e, Error::AlreadyExists(ref p) if p == &dest.join("a.txt")));
    assert_eq!(tree(&env.root()), before);
    assert!(outcome.is_empty());
    assert!(src_dir.exists());
}

#[test]
fn missing_source_and_bad_destination_fail_planning() {
    let env = Env::new();
    let f = env.write("f.txt", b"f");
    let items = [BatchTransferItem {
        src: env.path("missing"),
        dst: env.path("x"),
    }];
    assert_eq!(
        plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Abort)
            .unwrap_err()
            .code(),
        "not_found"
    );
    let items = [BatchTransferItem {
        src: f.clone(),
        dst: env.path("nope/f.txt"),
    }];
    assert_eq!(
        plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Abort)
            .unwrap_err()
            .code(),
        "not_found"
    );
    let items = [BatchTransferItem {
        src: f.clone(),
        dst: env.path("f.txt/inner"),
    }];
    assert_eq!(
        plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Abort)
            .unwrap_err()
            .code(),
        "not_a_directory"
    );
}

// ---------------------------------------------------------------------------
// Conflict policies
// ---------------------------------------------------------------------------

#[test]
fn keep_both_numbers_files_dirs_and_dotfiles() {
    let env = Env::new();
    let src = env.mkdir("src");
    let notes = env.write("src/notes.txt", b"new");
    let bashrc = env.write("src/.bashrc", b"rc");
    let photos = env.mkdir("src/photos");
    env.write("src/photos/p.jpg", b"p");
    let dest = env.mkdir("dest");
    env.write("dest/notes.txt", b"old");
    env.write("dest/notes (1).txt", b"old1");
    env.write("dest/.bashrc", b"oldrc");
    env.mkdir("dest/photos");

    let sources = [notes, bashrc, photos];
    let (r, o) = env.transfer_into(
        &sources,
        &dest,
        TransferMode::Copy,
        ConflictPolicy::KeepBoth,
    );
    r.unwrap();
    assert_eq!(
        ls(&dest),
        [
            ".bashrc",
            ".bashrc (1)",
            "notes (1).txt",
            "notes (2).txt",
            "notes.txt",
            "photos",
            "photos (1)"
        ]
    );
    assert_eq!(fs::read(dest.join("notes (2).txt")).unwrap(), b"new");
    assert_eq!(fs::read(dest.join("notes.txt")).unwrap(), b"old");
    assert_eq!(fs::read(dest.join("photos (1)/p.jpg")).unwrap(), b"p");
    assert_eq!(o.created.len(), 3);
    assert!(src.join("notes.txt").exists(), "copy keeps the source");
}

#[test]
fn copying_into_the_same_folder_always_keeps_both() {
    let env = Env::new();
    let f = env.write("notes.txt", b"n");
    let d = env.mkdir("dir");
    env.write("dir/inner.txt", b"i");
    for policy in [
        ConflictPolicy::Abort,
        ConflictPolicy::Overwrite,
        ConflictPolicy::Skip,
    ] {
        let (r, _) = env.transfer_into(
            &[f.clone(), d.clone()],
            &env.root(),
            TransferMode::Copy,
            policy,
        );
        r.unwrap();
    }
    assert_eq!(
        ls(&env.root()),
        [
            "dir",
            "dir (1)",
            "dir (2)",
            "dir (3)",
            "notes (1).txt",
            "notes (2).txt",
            "notes (3).txt",
            "notes.txt"
        ]
    );
    assert_eq!(fs::read(env.path("dir (2)/inner.txt")).unwrap(), b"i");
    assert!(env.trash.is_empty(), "nothing may be overwritten");
}

#[test]
fn moving_onto_itself_is_a_noop() {
    let env = Env::new();
    let f = env.write("f.txt", b"f");
    let (r, o) = env.transfer_into(
        std::slice::from_ref(&f),
        &env.root(),
        TransferMode::Move,
        ConflictPolicy::Abort,
    );
    let plan = r.unwrap();
    assert_eq!(plan.items[0].action, PlannedAction::SkipSameLocation);
    assert_eq!(o.skipped, vec![f.clone()]);
    assert!(f.exists());
}

#[test]
fn batch_items_with_the_same_destination_are_conflicts() {
    let env = Env::new();
    let a = env.write("a/x.txt", b"a");
    let b = env.write("b/x.txt", b"b");
    let dest = env.mkdir("dest");
    let sources = [a, b];
    let items = batch_items_into(&sources, &dest).unwrap();
    let plan = plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Abort).unwrap();
    assert_eq!(plan.conflicts, vec![dest.join("x.txt")]);
    assert_eq!(
        plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Overwrite)
            .unwrap_err()
            .code(),
        "invalid_path"
    );
    let (r, _) = env.transfer_into(
        &sources,
        &dest,
        TransferMode::Copy,
        ConflictPolicy::KeepBoth,
    );
    r.unwrap();
    assert_eq!(ls(&dest), ["x (1).txt", "x.txt"]);
    assert_eq!(fs::read(dest.join("x (1).txt")).unwrap(), b"b");
}

#[test]
fn skip_leaves_existing_entries_alone() {
    let env = Env::new();
    let a = env.write("src/a.txt", b"new-a");
    let b = env.write("src/b.txt", b"new-b");
    let dest = env.mkdir("dest");
    env.write("dest/a.txt", b"old-a");
    let (r, o) = env.transfer_into(
        &[a.clone(), b.clone()],
        &dest,
        TransferMode::Move,
        ConflictPolicy::Skip,
    );
    r.unwrap();
    assert_eq!(fs::read(dest.join("a.txt")).unwrap(), b"old-a");
    assert_eq!(fs::read(dest.join("b.txt")).unwrap(), b"new-b");
    assert!(a.exists(), "skipped source stays");
    assert!(!b.exists());
    assert_eq!(o.skipped, vec![a]);
    assert_eq!(o.moved, vec![(b, dest.join("b.txt"))]);
}

#[test]
fn overwrite_sends_the_existing_entry_to_the_trash_and_undo_restores_it() {
    let env = Env::new();
    let src = env.write("src/report.txt", b"new");
    let dest = env.mkdir("dest");
    env.write("dest/report.txt", b"old");
    let (r, o) = env.transfer_into(
        std::slice::from_ref(&src),
        &dest,
        TransferMode::Copy,
        ConflictPolicy::Overwrite,
    );
    let plan = r.unwrap();
    assert_eq!(plan.items[0].action, PlannedAction::Overwrite);
    assert_eq!(fs::read(dest.join("report.txt")).unwrap(), b"new");
    assert_eq!(o.trashed.len(), 1);
    assert_eq!(env.trash.len(), 1);

    let journal = Journal::default();
    let id = journal.record(ActorKind::User, "copy", o.journal_ops());
    let undone = journal.undo_entry(id, &env.trash).unwrap();
    assert!(undone.undone);
    assert_eq!(fs::read(dest.join("report.txt")).unwrap(), b"old");
    // The copy went to the trash rather than being deleted.
    assert_eq!(env.trash.len(), 1);
    assert_eq!(fs::read(&src).unwrap(), b"new");
}

#[test]
fn overwrite_with_move_replaces_folders_whole() {
    let env = Env::new();
    let src = env.mkdir("src/pics");
    env.write("src/pics/new.jpg", b"n");
    let dest = env.mkdir("dest");
    env.write("dest/pics/old.jpg", b"o");
    let (r, o) = env.transfer_into(
        std::slice::from_ref(&src),
        &dest,
        TransferMode::Move,
        ConflictPolicy::Overwrite,
    );
    r.unwrap();
    assert_eq!(ls(&dest.join("pics")), ["new.jpg"]);
    assert!(!src.exists());

    let journal = Journal::default();
    journal.record(ActorKind::User, "move", o.journal_ops());
    journal.undo_last(&env.trash).unwrap();
    assert_eq!(ls(&src), ["new.jpg"]);
    assert_eq!(ls(&dest.join("pics")), ["old.jpg"]);
}

#[test]
fn overwriting_a_folder_that_contains_the_source_is_refused() {
    let env = Env::new();
    let inner = env.write("x/x", b"inner");
    let items = [BatchTransferItem {
        src: inner,
        dst: env.path("x"),
    }];
    let e = plan_transfer(&items, TransferMode::Move, ConflictPolicy::Overwrite).unwrap_err();
    assert_eq!(e.code(), "invalid_path");
}

// ---------------------------------------------------------------------------
// Execution details
// ---------------------------------------------------------------------------

#[test]
fn progress_reaches_the_planned_totals() {
    let env = Env::new();
    let big = env.write("src/big.bin", &vec![1u8; 600 * 1024]);
    let small = env.write("src/small.txt", b"hello");
    let dest = env.mkdir("dest");
    let items = batch_items_into(&[big, small], &dest).unwrap();
    let (r, o, events) = env.transfer(&items, TransferMode::Copy, ConflictPolicy::Abort);
    let plan = r.unwrap();
    assert_eq!(plan.files_total, 2);
    assert_eq!(plan.bytes_total, 600 * 1024 + 5);
    let last = events.last().unwrap();
    assert!(last.finished);
    assert_eq!(last.files_done, 2);
    assert_eq!(last.bytes_done, plan.bytes_total);
    assert_eq!(last.files_total, 2);
    assert_eq!(o.bytes_done, plan.bytes_total);
    assert_eq!(events.iter().filter(|e| e.finished).count(), 1);
    // 600 KB is copied in three 256 KB chunks; progress is monotonic.
    assert!(events
        .windows(2)
        .all(|w| w[0].bytes_done <= w[1].bytes_done));
    assert!(events.iter().any(|e| e.current_name == "big.bin"));
    assert_eq!(fs::read(dest.join("big.bin")).unwrap().len(), 600 * 1024);
}

#[test]
fn cancel_mid_copy_removes_the_partial_file() {
    let env = Env::new();
    let done = env.write("src/a-small.txt", b"small");
    let big = env.write("src/b-big.bin", &vec![3u8; 1024 * 1024]);
    let dest = env.mkdir("dest");
    let items = batch_items_into(&[done, big], &dest).unwrap();
    let plan = plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Abort).unwrap();

    let cancel = AtomicBool::new(false);
    let mut events = Vec::new();
    let mut on_progress = |p: &TransferProgress| {
        // Cancel once the big file is partly written.
        if p.current_name == "b-big.bin" && p.bytes_done > 5 {
            cancel.store(true, Ordering::Relaxed);
        }
        events.push(p.clone());
    };
    let mut ctl = TransferControl {
        job_id: 7,
        cancel: &cancel,
        trash: &env.trash,
        on_progress: &mut on_progress,
    };
    let mut outcome = TransferOutcome::default();
    let e = execute_plan(&plan, &mut ctl, &mut outcome).unwrap_err();
    assert!(matches!(e, Error::Cancelled));
    assert_eq!(e.code(), "cancelled");
    assert_eq!(
        ls(&dest),
        ["a-small.txt"],
        "only the half-written file is removed"
    );
    assert_eq!(outcome.created, vec![dest.join("a-small.txt")]);
    assert!(events.last().unwrap().finished);
    assert!(events.iter().all(|e| e.job_id == 7));
}

#[test]
fn cancelled_move_keeps_sources() {
    let env = Env::new();
    let a = env.write("src/a.txt", b"a");
    let dest = env.mkdir("dest");
    let items = batch_items_into(std::slice::from_ref(&a), &dest).unwrap();
    let plan = plan_transfer(&items, TransferMode::Move, ConflictPolicy::Abort).unwrap();
    let cancel = AtomicBool::new(true);
    let mut sink = |_: &TransferProgress| {};
    let mut ctl = TransferControl {
        job_id: 1,
        cancel: &cancel,
        trash: &env.trash,
        on_progress: &mut sink,
    };
    let mut outcome = TransferOutcome::default();
    assert!(matches!(
        execute_plan(&plan, &mut ctl, &mut outcome),
        Err(Error::Cancelled)
    ));
    assert!(a.exists());
    assert!(ls(&dest).is_empty());
}

#[cfg(unix)]
#[test]
fn symlinks_are_copied_as_links_even_in_loops() {
    use std::os::unix::fs::symlink;
    let env = Env::new();
    let src = env.mkdir("src");
    env.write("src/real.txt", b"r");
    symlink("real.txt", src.join("link.txt")).unwrap();
    symlink("..", src.join("loop")).unwrap(); // points back at its own parent
    symlink("does-not-exist", src.join("broken")).unwrap();
    let dest = env.mkdir("dest");

    let items = batch_items_into(std::slice::from_ref(&src), &dest).unwrap();
    let plan = plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Abort).unwrap();
    assert_eq!(plan.files_total, 4);
    assert_eq!(plan.bytes_total, 1);
    let (r, _, _) = env.transfer(&items, TransferMode::Copy, ConflictPolicy::Abort);
    r.unwrap();

    let out = dest.join("src");
    assert_eq!(ls(&out), ["broken", "link.txt", "loop", "real.txt"]);
    for (name, target) in [
        ("link.txt", "real.txt"),
        ("loop", ".."),
        ("broken", "does-not-exist"),
    ] {
        let p = out.join(name);
        assert!(
            fs::symlink_metadata(&p).unwrap().file_type().is_symlink(),
            "{name}"
        );
        assert_eq!(fs::read_link(&p).unwrap(), PathBuf::from(target));
    }
}

#[cfg(unix)]
#[test]
fn fifos_are_skipped_without_blocking() {
    let env = Env::new();
    let src = env.mkdir("src");
    env.write("src/a.txt", b"a");
    let fifo = src.join("pipe");
    let c = std::ffi::CString::new(fifo.to_str().unwrap()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o644) }, 0);
    let dest = env.mkdir("dest");
    let (r, o) = env.transfer_into(
        std::slice::from_ref(&src),
        &dest,
        TransferMode::Copy,
        ConflictPolicy::Abort,
    );
    r.unwrap();
    assert_eq!(ls(&dest.join("src")), ["a.txt"]);
    assert_eq!(o.skipped, vec![fifo.clone()]);

    // A FIFO as a top-level copy source is skipped too.
    let (r, o) = env.transfer_into(
        std::slice::from_ref(&fifo),
        &dest,
        TransferMode::Copy,
        ConflictPolicy::Abort,
    );
    assert_eq!(r.unwrap().items[0].action, PlannedAction::SkipSpecial);
    assert_eq!(o.skipped, vec![fifo]);
}

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

#[test]
fn undo_create_sends_it_to_the_trash() {
    let env = Env::new();
    let journal = Journal::default();
    let f = create_file(&env.root(), "new.txt").unwrap();
    let d = create_dir(&env.root(), "new-dir").unwrap();
    let id_f = journal.record(
        ActorKind::User,
        "new file",
        vec![ReversibleOp::Created {
            path: f.path.clone().into(),
        }],
    );
    journal.record(
        ActorKind::User,
        "new folder",
        vec![ReversibleOp::Created {
            path: d.path.clone().into(),
        }],
    );
    assert_eq!(journal.undo_last(&env.trash).unwrap().summary, "new folder");
    assert_eq!(journal.undo_last(&env.trash).unwrap().id, id_f);
    assert!(ls(&env.root()).is_empty());
    assert_eq!(env.trash.len(), 2, "undo of create trashes, never deletes");
    assert_eq!(
        journal.undo_last(&env.trash).unwrap_err().code(),
        "undo_unavailable"
    );
}

#[test]
fn undo_rename_and_its_safety_checks() {
    let env = Env::new();
    let journal = Journal::default();
    let a = env.write("a.txt", b"a");
    rename_entry(&a, "b.txt").unwrap();
    let op = ReversibleOp::Moved {
        from: a.clone(),
        to: env.path("b.txt"),
    };
    let id = journal.record(ActorKind::User, "rename", vec![op.clone()]);

    // Something new took the old name: refuse, change nothing.
    env.write("a.txt", b"intruder");
    let e = journal.undo_entry(id, &env.trash).unwrap_err();
    assert_eq!(e.code(), "undo_unavailable");
    assert_eq!(fs::read(&a).unwrap(), b"intruder");
    assert_eq!(fs::read(env.path("b.txt")).unwrap(), b"a");
    assert!(!journal.get(id).unwrap().undone);

    fs::remove_file(&a).unwrap();
    journal.undo_entry(id, &env.trash).unwrap();
    assert_eq!(ls(&env.root()), ["a.txt"]);
    assert_eq!(
        journal.undo_entry(id, &env.trash).unwrap_err().code(),
        "undo_unavailable"
    );
}

#[test]
fn undo_case_only_rename() {
    let env = Env::new();
    let lower = env.write("readme.md", b"doc");
    rename_entry(&lower, "README.md").unwrap();
    let journal = Journal::default();
    journal.record(
        ActorKind::User,
        "rename",
        vec![ReversibleOp::Moved {
            from: lower.clone(),
            to: env.path("README.md"),
        }],
    );
    journal.undo_last(&env.trash).unwrap();
    assert_eq!(ls(&env.root()), ["readme.md"]);
}

#[test]
fn undo_move_restores_sources() {
    let env = Env::new();
    let a = env.write("src/a.txt", b"a");
    let dir = env.mkdir("src/dir");
    env.write("src/dir/inner.txt", b"i");
    let dest = env.mkdir("dest");
    let (r, o) = env.transfer_into(
        &[a.clone(), dir.clone()],
        &dest,
        TransferMode::Move,
        ConflictPolicy::Abort,
    );
    r.unwrap();
    assert_eq!(ls(&env.path("src")), Vec::<String>::new());

    let journal = Journal::default();
    let id = journal.record(ActorKind::Agent, "move 2 items", o.journal_ops());
    let summary = journal.undo_entry(id, &env.trash).unwrap();
    assert_eq!(summary.actor, ActorKind::Agent);
    assert!(summary.undone);
    assert_eq!(ls(&env.path("src")), ["a.txt", "dir"]);
    assert_eq!(fs::read(dir.join("inner.txt")).unwrap(), b"i");
    assert!(ls(&dest).is_empty());
}

#[test]
fn undo_move_refuses_when_the_target_was_removed_externally() {
    let env = Env::new();
    let a = env.write("src/a.txt", b"a");
    let dest = env.mkdir("dest");
    let (r, o) = env.transfer_into(
        std::slice::from_ref(&a),
        &dest,
        TransferMode::Move,
        ConflictPolicy::Abort,
    );
    r.unwrap();
    let journal = Journal::default();
    let id = journal.record(ActorKind::User, "move", o.journal_ops());

    fs::remove_file(dest.join("a.txt")).unwrap();
    let e = journal.undo_entry(id, &env.trash).unwrap_err();
    assert!(matches!(e, Error::UndoUnavailable(ref m) if m.contains("no longer exists")));
    assert!(!a.exists());
    assert!(!journal.get(id).unwrap().undone);
}

#[test]
fn undo_copy_trashes_the_copies() {
    let env = Env::new();
    let a = env.write("src/a.txt", b"a");
    let dir = env.mkdir("src/dir");
    env.write("src/dir/x.txt", b"x");
    let dest = env.mkdir("dest");
    let (r, o) = env.transfer_into(
        &[a.clone(), dir.clone()],
        &dest,
        TransferMode::Copy,
        ConflictPolicy::Abort,
    );
    r.unwrap();
    let journal = Journal::default();
    journal.record(ActorKind::User, "copy", o.journal_ops());
    journal.undo_last(&env.trash).unwrap();
    assert!(ls(&dest).is_empty());
    assert_eq!(env.trash.len(), 2);
    assert!(
        a.exists() && dir.join("x.txt").exists(),
        "sources untouched"
    );
}

#[test]
fn undo_trash_restores_from_the_trash() {
    let env = Env::new();
    let a = env.write("a.txt", b"a");
    let journal = Journal::default();
    let ops = trash_paths(&env.trash, std::slice::from_ref(&a)).unwrap();
    assert!(matches!(ops[0], ReversibleOp::Trashed { .. }));
    assert!(!a.exists());
    journal.record(ActorKind::User, "trash", ops);
    journal.undo_last(&env.trash).unwrap();
    assert_eq!(fs::read(&a).unwrap(), b"a");
    assert!(env.trash.is_empty());
}

#[test]
fn journal_capacity_evicts_old_entries() {
    let journal = Journal::new(2);
    for i in 0..3 {
        journal.record(ActorKind::User, format!("{i}"), vec![]);
    }
    let summaries: Vec<String> = journal.list(10).into_iter().map(|e| e.summary).collect();
    assert_eq!(summaries, ["2", "1"]);
}

// ---------------------------------------------------------------------------
// Audit round 1 regressions
// ---------------------------------------------------------------------------

/// H-2: two items overwriting the same *pre-existing* destination are
/// refused at planning time; nothing is trashed or written.
#[test]
fn duplicate_targets_onto_an_existing_file_cannot_overwrite() {
    let env = Env::new();
    let a = env.write("a/x.txt", b"a");
    let b = env.write("b/x.txt", b"b");
    let dest = env.mkdir("dest");
    env.write("dest/x.txt", b"existing");
    let before = tree(&env.root());

    let items = batch_items_into(&[a.clone(), b.clone()], &dest).unwrap();
    for mode in [TransferMode::Copy, TransferMode::Move] {
        let e = plan_transfer(&items, mode, ConflictPolicy::Overwrite).unwrap_err();
        assert!(
            matches!(e, Error::InvalidPath(ref m) if m.contains("several items")),
            "{e:?}"
        );
        let (r, o, _) = env.transfer(&items, mode, ConflictPolicy::Overwrite);
        assert_eq!(r.unwrap_err().code(), "invalid_path");
        assert!(o.is_empty());
    }
    assert_eq!(tree(&env.root()), before);
    assert!(env.trash.is_empty());

    // Other policies resolve it safely.
    let plan = plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Skip).unwrap();
    assert_eq!(plan.conflicts.len(), 2);
    assert!(plan
        .items
        .iter()
        .all(|i| i.action == PlannedAction::SkipConflict));
    let plan = plan_transfer(&items, TransferMode::Copy, ConflictPolicy::KeepBoth).unwrap();
    assert_eq!(plan.items[0].dst, dest.join("x (1).txt"));
    assert_eq!(plan.items[1].dst, dest.join("x (2).txt"));
}

/// M-1: destinations are keyed by canonical parent + folded name, so
/// `dest/./x.txt`, `dest/x.txt` and `dest/X.txt` collide in a batch.
#[test]
fn batch_destinations_are_normalised_before_comparing() {
    let env = Env::new();
    let a = env.write("a/x.txt", b"a");
    let b = env.write("b/x.txt", b"b");
    let c = env.write("c/x.txt", b"c");
    let dest = env.mkdir("dest");
    let items = [
        BatchTransferItem {
            src: a,
            dst: dest.join(".").join("x.txt"),
        },
        BatchTransferItem {
            src: b,
            dst: dest.join("x.txt"),
        },
        BatchTransferItem {
            src: c,
            dst: dest.join("X.txt"),
        },
    ];
    let plan = plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Abort).unwrap();
    assert_eq!(plan.conflicts, vec![dest.join("x.txt"), dest.join("X.txt")]);
    assert_eq!(
        plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Overwrite)
            .unwrap_err()
            .code(),
        "invalid_path"
    );
    let (r, _, _) = env.transfer(&items, TransferMode::Copy, ConflictPolicy::KeepBoth);
    r.unwrap();
    // `X (1).txt` folds to the already claimed `x (1).txt`.
    assert_eq!(ls(&dest), ["X (2).txt", "x (1).txt", "x.txt"]);
}

/// M-1: a destination reached through a symlinked parent that is really
/// the source is "onto itself", never a conflict to overwrite.
#[cfg(unix)]
#[test]
fn overwrite_through_a_symlinked_parent_never_trashes_the_source() {
    use std::os::unix::fs::symlink;
    let env = Env::new();
    let src = env.write("a.txt", b"precious");
    let link = env.tmp.path().join("work_link");
    symlink(env.root(), &link).unwrap();
    let items = [BatchTransferItem {
        src: src.clone(),
        dst: link.join("a.txt"),
    }];

    let (r, o, _) = env.transfer(&items, TransferMode::Move, ConflictPolicy::Overwrite);
    assert_eq!(r.unwrap().items[0].action, PlannedAction::SkipSameLocation);
    assert!(o.trashed.is_empty());
    assert_eq!(fs::read(&src).unwrap(), b"precious");

    let (r, o, _) = env.transfer(&items, TransferMode::Copy, ConflictPolicy::Overwrite);
    let plan = r.unwrap();
    assert_eq!(plan.items[0].action, PlannedAction::Transfer);
    assert!(plan.items[0].renamed, "copy onto itself keeps both");
    assert!(o.trashed.is_empty());
    assert!(env.trash.is_empty());
    assert_eq!(fs::read(&src).unwrap(), b"precious");
    assert_eq!(ls(&env.root()), ["a (1).txt", "a.txt"]);
}

/// M-1: Overwrite never trashes a folder that contains a source, even when
/// it is named through a symlink.
#[cfg(unix)]
#[test]
fn overwrite_never_trashes_an_ancestor_of_a_source_via_symlink() {
    use std::os::unix::fs::symlink;
    let env = Env::new();
    let src = env.write("dir/a.txt", b"precious");
    let other = env.mkdir("other");
    let dir_alias = env.tmp.path().join("alias");
    symlink(env.root(), &dir_alias).unwrap();
    // Moving `other` to `alias/dir` would overwrite the folder holding `a.txt`.
    let items = [
        BatchTransferItem {
            src: src.clone(),
            dst: env.path("a.txt"),
        },
        BatchTransferItem {
            src: other,
            dst: dir_alias.join("dir"),
        },
    ];
    let e = plan_transfer(&items, TransferMode::Move, ConflictPolicy::Overwrite).unwrap_err();
    assert!(
        matches!(e, Error::InvalidPath(ref m) if m.contains("contains a source")),
        "{e:?}"
    );
    assert_eq!(fs::read(&src).unwrap(), b"precious");
}

/// H-1: NFC and NFD names are distinct files on ext4 / NTFS; renaming one
/// onto the other must be refused (on APFS they are the same file).
#[test]
fn rename_between_normalization_variants_never_overwrites() {
    let env = Env::new();
    let nfc = env.write("caf\u{e9}.txt", b"nfc");
    let nfd = env.path("cafe\u{301}.txt");
    if nfd.exists() {
        eprintln!("skipped: normalization-insensitive file system");
        return;
    }
    fs::write(&nfd, b"nfd").unwrap();
    let e = rename_entry(&nfc, "cafe\u{301}.txt").unwrap_err();
    assert_eq!(e.code(), "already_exists");
    assert_eq!(fs::read(&nfc).unwrap(), b"nfc");
    assert_eq!(fs::read(&nfd).unwrap(), b"nfd");

    // Same through a batch move and an Undo.
    let items = [BatchTransferItem {
        src: nfc.clone(),
        dst: nfd.clone(),
    }];
    let plan = plan_transfer(&items, TransferMode::Move, ConflictPolicy::Abort).unwrap();
    assert_eq!(plan.conflicts, vec![nfd.clone()]);
    let journal = Journal::default();
    let id = journal.record(
        ActorKind::User,
        "fake rename",
        vec![ReversibleOp::Moved {
            from: nfc.clone(),
            to: nfd.clone(),
        }],
    );
    assert_eq!(
        journal.undo_entry(id, &env.trash).unwrap_err().code(),
        "undo_unavailable"
    );
    assert_eq!(fs::read(&nfc).unwrap(), b"nfc");
    assert_eq!(fs::read(&nfd).unwrap(), b"nfd");
}
