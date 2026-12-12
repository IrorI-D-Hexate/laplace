//! File-system behaviour that differs on Linux: non-UTF-8 names, symlinks,
//! permissions, FIFOs, pseudo files and inotify.
#![cfg(unix)]

use laplace_core::core::errors::Error;
use laplace_core::models::file_entry::FileKind;
use laplace_core::models::path::PathRef;
use laplace_core::services::fs::listing::{list_dir, list_dir_sync, ListOptions, SortKey};
use laplace_core::services::fs::preview::{read_preview_sync, PreviewContent};
use laplace_core::services::fs::watcher::DirWatcher;
use std::ffi::{CString, OsStr};
use std::fs;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

fn names(dir: &Path, opts: &ListOptions) -> Vec<String> {
    list_dir_sync(dir, opts)
        .unwrap()
        .entries
        .into_iter()
        .map(|e| e.name)
        .collect()
}

fn is_root() -> bool {
    unsafe { libc::geteuid() == 0 }
}

fn mkfifo(path: &Path) {
    let c = CString::new(path.as_os_str().as_bytes()).unwrap();
    assert_eq!(
        unsafe { libc::mkfifo(c.as_ptr(), 0o644) },
        0,
        "mkfifo failed"
    );
}

#[test]
fn non_utf8_name_can_be_listed_and_reopened() {
    let tmp = tempfile::tempdir().unwrap();
    let raw = tmp.path().join(OsStr::from_bytes(b"caf\xe9.txt")); // Latin-1 é
    if let Err(e) = fs::write(&raw, b"hello") {
        // macOS APFS (and ZFS with utf8only=on) rejects non-UTF-8 file names
        // at creation time with EILSEQ / EINVAL.
        if matches!(e.raw_os_error(), Some(libc::EILSEQ | libc::EINVAL)) {
            eprintln!("skipped: file system rejects non-UTF-8 file names: {e}");
            return;
        }
        panic!("unexpected write error: {e}");
    }
    // Some syscall-filtering sandboxes reject non-UTF-8 path arguments to
    // stat(2) with EFAULT; real Linux file systems accept them.
    if let Err(e) = fs::symlink_metadata(&raw) {
        if e.raw_os_error() == Some(libc::EFAULT) {
            eprintln!("skipped: this environment rejects non-UTF-8 paths in stat(2): {e}");
            return;
        }
    }

    let listed = list_dir_sync(tmp.path(), &ListOptions::default()).unwrap();
    let entry = &listed.entries[0];
    assert!(entry.name.contains('\u{FFFD}'));
    let b64 = entry.raw_path_b64.clone().expect("raw bytes must be sent");

    // What the front end sends back:
    let back = PathRef {
        path: entry.path.clone(),
        raw_path_b64: Some(b64),
    }
    .to_path_buf()
    .unwrap();
    assert_eq!(back, raw);
    let p = read_preview_sync(&back, 1024).unwrap();
    assert!(matches!(p.content, PreviewContent::Text { ref text, .. } if text == "hello"));
}

#[test]
fn symlink_to_dir_is_enterable_and_sorted_with_dirs() {
    let tmp = tempfile::tempdir().unwrap();
    fs::create_dir(tmp.path().join("real")).unwrap();
    fs::write(tmp.path().join("aaa.txt"), b"x").unwrap();
    symlink(tmp.path().join("real"), tmp.path().join("zlink")).unwrap();

    let r = list_dir_sync(tmp.path(), &ListOptions::default()).unwrap();
    let link = r.entries.iter().find(|e| e.name == "zlink").unwrap();
    assert_eq!(link.kind, FileKind::Symlink);
    assert_eq!(link.target_kind, Some(FileKind::Dir));
    assert!(link.is_dir_like());
    assert!(!link.is_broken_link);
    assert_eq!(
        names(tmp.path(), &ListOptions::default()),
        ["real", "zlink", "aaa.txt"]
    );

    // And listing through the link works.
    assert!(list_dir_sync(&tmp.path().join("zlink"), &ListOptions::default()).is_ok());
}

#[test]
fn broken_symlink_is_reported_not_fatal() {
    let tmp = tempfile::tempdir().unwrap();
    symlink(tmp.path().join("missing"), tmp.path().join("dangling")).unwrap();

    let r = list_dir_sync(tmp.path(), &ListOptions::default()).unwrap();
    let e = &r.entries[0];
    assert!(e.is_broken_link);
    assert_eq!(e.target_kind, None);
    assert!(e.link_target.as_deref().unwrap().ends_with("missing"));

    let p = read_preview_sync(&tmp.path().join("dangling"), 1024).unwrap();
    assert!(matches!(p.content, PreviewContent::Unavailable { .. }));
}

#[test]
fn hidden_files_are_filtered_and_counted() {
    let tmp = tempfile::tempdir().unwrap();
    fs::write(tmp.path().join(".hidden"), b"").unwrap();
    fs::write(tmp.path().join("shown"), b"").unwrap();

    let r = list_dir_sync(tmp.path(), &ListOptions::default()).unwrap();
    assert_eq!(r.total, 1);
    assert_eq!(r.hidden_count, 1);
    let opts = ListOptions {
        show_hidden: true,
        ..Default::default()
    };
    assert_eq!(names(tmp.path(), &opts), [".hidden", "shown"]);
}

#[test]
fn case_variants_have_a_stable_order() {
    let tmp = tempfile::tempdir().unwrap();
    fs::write(tmp.path().join("makefile"), b"").unwrap();
    if tmp.path().join("Makefile").exists() {
        // Default macOS APFS is case-insensitive, so `makefile` and `Makefile`
        // refer to the same directory entry; `compare_names` itself is covered
        // by unit tests in `services::fs::listing`.
        eprintln!("skipped: temporary directory is on a case-insensitive file system");
        return;
    }
    for n in ["Makefile", "README.md", "readme.md", "b"] {
        fs::write(tmp.path().join(n), b"").unwrap();
    }
    let expected = ["b", "Makefile", "makefile", "README.md", "readme.md"];
    for _ in 0..3 {
        assert_eq!(names(tmp.path(), &ListOptions::default()), expected);
    }
}

#[test]
fn sort_by_size_desc_keeps_dirs_first_and_paginates() {
    let tmp = tempfile::tempdir().unwrap();
    fs::create_dir(tmp.path().join("dir")).unwrap();
    fs::write(tmp.path().join("small"), vec![0u8; 1]).unwrap();
    fs::write(tmp.path().join("big"), vec![0u8; 100]).unwrap();
    fs::write(tmp.path().join("mid"), vec![0u8; 10]).unwrap();
    let opts = ListOptions {
        sort_key: SortKey::Size,
        sort_asc: false,
        ..Default::default()
    };
    assert_eq!(names(tmp.path(), &opts), ["dir", "big", "mid", "small"]);

    let page = list_dir_sync(
        tmp.path(),
        &ListOptions {
            offset: 1,
            limit: Some(2),
            ..opts
        },
    )
    .unwrap();
    assert_eq!(page.total, 4);
    assert_eq!(page.next_offset, Some(3));
    let got: Vec<_> = page.entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(got, ["big", "mid"]);
}

#[test]
fn unreadable_directory_gives_permission_denied() {
    if is_root() {
        eprintln!("skipped: running as root");
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let locked = tmp.path().join("locked");
    fs::create_dir(&locked).unwrap();
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
    let err = list_dir_sync(&locked, &ListOptions::default()).unwrap_err();
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(matches!(err, Error::PermissionDenied(_)), "{err:?}");
}

#[test]
fn missing_directory_gives_not_found() {
    let err =
        list_dir_sync(Path::new("/definitely/not/here"), &ListOptions::default()).unwrap_err();
    assert_eq!(err.code(), "not_found");
}

#[test]
fn fifo_is_listed_and_never_read() {
    let tmp = tempfile::tempdir().unwrap();
    let fifo = tmp.path().join("pipe");
    mkfifo(&fifo);
    symlink(&fifo, tmp.path().join("pipe-link")).unwrap();

    let r = list_dir_sync(tmp.path(), &ListOptions::default()).unwrap();
    assert!(r.entries.iter().any(|e| e.kind == FileKind::Fifo));

    // Would block forever if the preview opened the FIFO for reading.
    let (tx, rx) = mpsc::channel();
    let paths = [fifo.clone(), tmp.path().join("pipe-link")];
    std::thread::spawn(move || {
        for p in paths {
            tx.send(read_preview_sync(&p, 1024).map(|p| p.content))
                .unwrap();
        }
    });
    for _ in 0..2 {
        let content = rx
            .recv_timeout(Duration::from_secs(5))
            .expect("preview blocked on a FIFO")
            .unwrap();
        assert!(
            matches!(content, PreviewContent::Unavailable { .. }),
            "{content:?}"
        );
    }
}

#[test]
fn device_and_pseudo_files_are_not_read() {
    if Path::new("/dev/zero").exists() {
        let p = read_preview_sync(Path::new("/dev/zero"), 1024).unwrap();
        assert!(matches!(p.content, PreviewContent::Unavailable { .. }));
    }
    if Path::new("/proc/self/status").exists() {
        let p = read_preview_sync(Path::new("/proc/self/status"), 1024).unwrap();
        assert!(matches!(p.content, PreviewContent::Unavailable { .. }));
    }
}

#[test]
fn preview_respects_byte_limit_and_detects_binary() {
    let tmp = tempfile::tempdir().unwrap();
    let text = tmp.path().join("big.txt");
    fs::write(&text, "a".repeat(10_000)).unwrap();
    match read_preview_sync(&text, 100).unwrap().content {
        PreviewContent::Text {
            text, truncated, ..
        } => {
            assert_eq!(text.len(), 100);
            assert!(truncated);
        }
        other => panic!("{other:?}"),
    }

    let bin = tmp.path().join("blob.dat");
    fs::write(&bin, [0x7f, b'E', b'L', b'F', 0, 1, 2]).unwrap();
    assert!(matches!(
        read_preview_sync(&bin, 100).unwrap().content,
        PreviewContent::Binary
    ));

    let img = tmp.path().join("pic.PNG");
    fs::write(&img, b"\x89PNG").unwrap();
    assert!(matches!(
        read_preview_sync(&img, 100).unwrap().content,
        PreviewContent::Image { mime: "image/png" }
    ));

    assert!(matches!(
        read_preview_sync(tmp.path(), 100).unwrap().content,
        PreviewContent::Directory {
            child_count: Some(3)
        }
    ));
}

#[tokio::test]
async fn async_listing_reports_errors_instead_of_panicking() {
    let err = list_dir("/nope/nope".into(), ListOptions::default())
        .await
        .unwrap_err();
    assert_eq!(err.code(), "not_found");
}

#[test]
fn watcher_reports_changes_once_per_burst_and_can_switch_dirs() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let (tx, rx) = mpsc::channel();
    let watcher = DirWatcher::new(move |p| {
        let _ = tx.send(p.to_path_buf());
    });

    watcher.watch(a.path()).unwrap();
    for i in 0..5 {
        fs::write(a.path().join(format!("f{i}")), b"x").unwrap();
    }
    let got = rx
        .recv_timeout(Duration::from_secs(5))
        .expect("no change event");
    assert_eq!(got, a.path());
    // The burst above must be coalesced into a single notification.
    assert!(rx.recv_timeout(Duration::from_millis(500)).is_err());

    // Switching releases the old watch.
    watcher.watch(b.path()).unwrap();
    assert_eq!(watcher.current().as_deref(), Some(b.path()));
    fs::write(a.path().join("ignored"), b"x").unwrap();
    fs::write(b.path().join("seen"), b"x").unwrap();
    let got = rx
        .recv_timeout(Duration::from_secs(5))
        .expect("no change event");
    assert_eq!(got, b.path());

    watcher.unwatch();
    assert!(watcher.current().is_none());
    assert!(matches!(
        watcher.watch(Path::new("/definitely/not/here")),
        Err(Error::NotFound(_)) | Err(Error::Io(_))
    ));
}

#[test]
fn listing_or_reading_the_watched_dir_does_not_trigger_a_change() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("file.txt"), b"content").unwrap();
    let (tx, rx) = mpsc::channel();
    let watcher = DirWatcher::new(move |p| {
        let _ = tx.send(p.to_path_buf());
    });
    watcher.watch(dir.path()).unwrap();

    // What the UI does after every change notification. If this produced an
    // event, change -> reload -> event -> reload would loop forever.
    for _ in 0..3 {
        list_dir_sync(dir.path(), &ListOptions::default()).unwrap();
        read_preview_sync(&dir.path().join("file.txt"), 1024).unwrap();
    }
    assert!(
        rx.recv_timeout(Duration::from_millis(600)).is_err(),
        "reading the directory must not be reported as a change"
    );
}
