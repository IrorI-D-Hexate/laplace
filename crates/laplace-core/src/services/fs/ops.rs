//! File operations: create, rename, copy and move.
//!
//! Everything here is synchronous; hosts should run it on a blocking thread.
//!
//! Copy / move is split in two phases so that callers (the GUI today, an MCP
//! agent in `v0.7.5`) can preview a batch before touching the disk:
//!
//! 1. [`plan_transfer`] validates names, rejects self-containment, resolves
//!    conflicts according to a [`ConflictPolicy`] and computes file / byte
//!    totals. It only reads metadata — **no side effects** (this is the
//!    `dry_run` mode).
//! 2. [`execute_plan`] performs the plan with cancellation, progress callbacks
//!    and overwrite-to-trash, and fills a [`TransferOutcome`] that can be turned
//!    into journal ops with [`TransferOutcome::journal_ops`].
//!
//! [`transfer_items`] runs both phases.

use crate::core::errors::{Error, Result};
use crate::models::file_entry::{FileEntry, FileKind};
use crate::models::path::PathRef;
use crate::services::fs::preview::is_in_pseudo_fs;
use crate::services::fs::trash::{TrashBackend, TrashedItem};
use crate::services::journal::ReversibleOp;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

/// Size of the streaming copy buffer.
pub const COPY_BUFFER_SIZE: usize = 256 * 1024;

/// Upper bound for `name (N).ext` numbering.
const MAX_KEEP_BOTH: u32 = 10_000;

// ---------------------------------------------------------------------------
// Name validation
// ---------------------------------------------------------------------------

/// Validates a single file or folder name for the current platform.
///
/// Always rejected: empty names, `.`, `..`, `/`, NUL and names longer than
/// 255 bytes (UTF-16 units on Windows).
///
/// On Windows the rules of [`validate_portable_entry_name`] apply as well.
/// On Unix they do **not**: `a:b`, `what?` or `aux.c` are legal names there
/// and refusing them would make existing files impossible to recreate.
/// Callers that want names that also work on Windows (e.g. for synced
/// folders or agents) can call [`validate_portable_entry_name`] explicitly.
pub fn validate_entry_name(name: &str) -> Result<()> {
    #[cfg(windows)]
    {
        validate_portable_entry_name(name)
    }
    #[cfg(not(windows))]
    {
        validate_basic_name(name)
    }
}

/// Validates `name` against the Windows rules on every platform:
/// in addition to the basic rules, rejects `\ < > : " | ? *`, control
/// characters `0x00..=0x1F`, reserved device names (`CON`, `PRN`, `AUX`,
/// `NUL`, `COM1`-`COM9`, `LPT1`-`LPT9`, case-insensitive, with or without an
/// extension) and trailing spaces / periods.
pub fn validate_portable_entry_name(name: &str) -> Result<()> {
    validate_basic_name(name)?;
    if name.encode_utf16().count() > 255 {
        return Err(invalid(name, "is too long"));
    }
    if let Some(c) = name
        .chars()
        .find(|c| matches!(c, '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*') || (*c as u32) < 0x20)
    {
        return Err(invalid(
            name,
            &format!("contains a character that is not allowed on Windows ({c:?})"),
        ));
    }
    if name.ends_with(' ') || name.ends_with('.') {
        return Err(invalid(name, "ends with a space or a period"));
    }
    let stem = name.split('.').next().unwrap_or(name).trim_end_matches(' ');
    let upper = stem.to_ascii_uppercase();
    let reserved = matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((upper.starts_with("COM") || upper.starts_with("LPT"))
            && upper.len() == 4
            && matches!(upper.as_bytes()[3], b'1'..=b'9'));
    if reserved {
        return Err(invalid(name, "is a reserved device name on Windows"));
    }
    Ok(())
}

fn validate_basic_name(name: &str) -> Result<()> {
    if name.is_empty() {
        return Err(Error::InvalidName("name must not be empty".into()));
    }
    if name == "." || name == ".." {
        return Err(invalid(name, "is reserved"));
    }
    if name.contains('/') {
        return Err(invalid(name, "contains a path separator"));
    }
    if name.contains('\0') {
        return Err(invalid(name, "contains a NUL character"));
    }
    #[cfg(windows)]
    if name.contains('\\') {
        return Err(invalid(name, "contains a path separator"));
    }
    #[cfg(not(windows))]
    if name.len() > 255 {
        return Err(invalid(name, "is too long"));
    }
    Ok(())
}

fn invalid(name: &str, why: &str) -> Error {
    Error::InvalidName(format!("{name:?} {why}"))
}

/// Validates the final component of `path` (lossy names are rejected only if
/// they contain a separator; non-UTF-8 bytes are allowed on Unix).
fn validate_path_name(path: &Path) -> Result<()> {
    let name = path
        .file_name()
        .ok_or_else(|| Error::InvalidPath(format!("{} has no file name", path.display())))?;
    match name.to_str() {
        Some(s) => validate_entry_name(s),
        // Non-UTF-8 names can only come from an existing file name on Unix;
        // `file_name()` already guarantees there is no separator.
        None => Ok(()),
    }
}

// ---------------------------------------------------------------------------
// Create / rename
// ---------------------------------------------------------------------------

/// Creates the folder `parent/name`. Fails with [`Error::AlreadyExists`] if
/// anything with that name exists.
pub fn create_dir(parent: &Path, name: &str) -> Result<FileEntry> {
    validate_entry_name(name)?;
    let path = parent.join(name);
    fs::create_dir(&path).map_err(|e| create_error(&path, e))?;
    Ok(FileEntry::from_path(&path))
}

/// Creates the empty file `parent/name` atomically (`create_new`). Fails with
/// [`Error::AlreadyExists`] if anything with that name exists.
pub fn create_file(parent: &Path, name: &str) -> Result<FileEntry> {
    validate_entry_name(name)?;
    let path = parent.join(name);
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| create_error(&path, e))?;
    Ok(FileEntry::from_path(&path))
}

/// Some platforms report creating over an existing directory as
/// `PermissionDenied`; anything that exists is `AlreadyExists`.
fn create_error(path: &Path, e: io::Error) -> Error {
    if e.kind() != io::ErrorKind::AlreadyExists && fs::symlink_metadata(path).is_ok() {
        return Error::AlreadyExists(path.to_path_buf());
    }
    Error::io_at(path, e)
}

/// Renames `target` to `new_name` within the same folder.
///
/// Never overwrites: if `dst` exists and is not the same entry (case-only
/// rename such as `readme.md` → `README.md` on a case-insensitive file
/// system), returns [`Error::AlreadyExists`]`(dst)`.
pub fn rename_entry(target: &Path, new_name: &str) -> Result<FileEntry> {
    validate_entry_name(new_name)?;
    let (Some(parent), Some(_)) = (target.parent(), target.file_name()) else {
        return Err(Error::InvalidPath(format!(
            "cannot rename {}",
            target.display()
        )));
    };
    fs::symlink_metadata(target).map_err(|e| Error::io_at(target, e))?;
    let dst = parent.join(new_name);
    if dst == target {
        return Ok(FileEntry::from_path(target));
    }
    if fs::symlink_metadata(&dst).is_ok() && !is_case_variant(target, &dst) {
        return Err(Error::AlreadyExists(dst));
    }
    fs::rename(target, &dst).map_err(|e| Error::io_at(target, e))?;
    Ok(FileEntry::from_path(&dst))
}

/// True if `a` and `b` are two spellings of **the same** file system entry
/// in the same folder whose names differ only in case / Unicode
/// normalization (a case-only rename on a case-insensitive file system).
///
/// The name comparison is only a pre-filter (and requires valid Unicode —
/// non-UTF-8 / lone-surrogate names never qualify). What decides is real
/// file identity ([`same_entry`]) of both the entries and their parents, so
/// two distinct files (e.g. NFC vs NFD names on NTFS, `ß` vs `ẞ`, or a
/// per-directory case-sensitive folder) are never treated as one. If the
/// identity cannot be established, the answer is `false` (callers then
/// refuse with `AlreadyExists`).
pub(crate) fn is_case_variant(a: &Path, b: &Path) -> bool {
    let (Some(na), Some(nb)) = (a.file_name(), b.file_name()) else {
        return false;
    };
    let (Some(sa), Some(sb)) = (na.to_str(), nb.to_str()) else {
        return false;
    };
    if fold_name(sa) != fold_name(sb) {
        return false;
    }
    let parent = |p: &Path| -> PathBuf {
        match p.parent() {
            Some(q) if !q.as_os_str().is_empty() => q.to_path_buf(),
            _ => PathBuf::from("."),
        }
    };
    same_entry(&parent(a), &parent(b)) && same_entry(a, b)
}

/// NFC + lowercase, used to pre-filter case variants and to key
/// destinations conservatively (case variants are treated as colliding).
fn fold_name(s: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    s.nfc().collect::<String>().to_lowercase()
}

/// A file system identity that does not follow symlinks.
#[cfg(unix)]
fn file_identity(path: &Path) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    fs::symlink_metadata(path).ok().map(|m| (m.dev(), m.ino()))
}

/// Identity of an already opened file (`fstat`).
#[cfg(unix)]
fn opened_identity(file: &File) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    file.metadata().ok().map(|m| (m.dev(), m.ino()))
}

/// Builds an identity from a volume serial number and file index; `0 / 0`
/// (left unset by some network / virtual file system drivers) is unknown,
/// so unrelated entries never look identical (fail closed).
#[cfg_attr(not(windows), allow(dead_code))]
fn identity_from_parts(volume_serial: u32, file_index: u64) -> Option<(u64, u64)> {
    if volume_serial == 0 && file_index == 0 {
        None
    } else {
        Some((u64::from(volume_serial), file_index))
    }
}

/// Volume serial number + file index from `GetFileInformationByHandle`,
/// opening the entry itself (not a symlink target) with no access rights.
/// `FILE_FLAG_OPEN_REPARSE_POINT` is used only here (a metadata query),
/// never when opening a file to read it (see [`open_source_file`]).
#[cfg(windows)]
fn file_identity(path: &Path) -> Option<(u64, u64)> {
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;

    const FILE_SHARE_ALL: u32 = 0x1 | 0x2 | 0x4; // READ | WRITE | DELETE
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000; // needed for folders
    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000; // do not follow links

    let file = OpenOptions::new()
        .access_mode(0)
        .share_mode(FILE_SHARE_ALL)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .ok()?;
    handle_identity(file.as_raw_handle())
}

/// Identity of an already opened file.
#[cfg(windows)]
fn opened_identity(file: &File) -> Option<(u64, u64)> {
    use std::os::windows::io::AsRawHandle;
    handle_identity(file.as_raw_handle())
}

/// `GetFileInformationByHandle` on a valid, open handle.
#[cfg(windows)]
fn handle_identity(handle: std::os::windows::io::RawHandle) -> Option<(u64, u64)> {
    use std::ffi::c_void;

    /// `BY_HANDLE_FILE_INFORMATION`: 13 DWORDs.
    #[repr(C)]
    struct ByHandleFileInformation {
        _attributes_and_times: [u32; 7],
        volume_serial_number: u32,
        _size_high: u32,
        _size_low: u32,
        _number_of_links: u32,
        file_index_high: u32,
        file_index_low: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandle(file: *mut c_void, info: *mut ByHandleFileInformation)
            -> i32;
    }

    let mut info = std::mem::MaybeUninit::<ByHandleFileInformation>::zeroed();
    // SAFETY: callers pass a handle owned by a live `File`, and `info`
    // points to writable memory of the documented layout.
    let ok = unsafe { GetFileInformationByHandle(handle, info.as_mut_ptr()) };
    if ok == 0 {
        return None;
    }
    // SAFETY: the call succeeded, so the structure was filled in (and it was
    // zero-initialised anyway).
    let info = unsafe { info.assume_init() };
    identity_from_parts(
        info.volume_serial_number,
        (u64::from(info.file_index_high) << 32) | u64::from(info.file_index_low),
    )
}

#[cfg(not(any(unix, windows)))]
fn file_identity(_path: &Path) -> Option<(u64, u64)> {
    None
}

/// True only if both paths exist and are provably the same entry.
pub(crate) fn same_entry(a: &Path, b: &Path) -> bool {
    match (file_identity(a), file_identity(b)) {
        (Some(x), Some(y)) => x == y,
        _ => false,
    }
}

/// True if `path` (an existing path, ideally canonical) is `root` or lies
/// inside it, decided by identity of each ancestor rather than by string
/// prefixes (so case / normalization variants cannot slip through).
fn is_within(path: &Path, root: &Path) -> bool {
    let Some(root_id) = file_identity(root) else {
        return false;
    };
    path.ancestors()
        .filter(|a| !a.as_os_str().is_empty())
        .any(|a| file_identity(a) == Some(root_id))
}

// ---------------------------------------------------------------------------
// Transfer types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferMode {
    Copy,
    Move,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictPolicy {
    /// Any conflict aborts the whole batch with [`Error::AlreadyExists`]
    /// before anything is written, so the front end can ask the user.
    #[default]
    Abort,
    /// Replace the existing entry. The existing entry is sent to the trash
    /// first (never deleted), and Undo can restore it. Folders are replaced
    /// as a whole, not merged.
    Overwrite,
    /// Leave the existing entry alone and do not transfer this item.
    Skip,
    /// Pick a free name: `name (1).ext`, `name (2).ext`, folders `name (1)`.
    KeepBoth,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferProgress {
    pub job_id: u64,
    pub current_name: String,
    pub files_done: usize,
    pub files_total: usize,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub finished: bool,
}

/// One source and its full destination path (not the destination folder).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BatchTransferItem {
    pub src: PathBuf,
    pub dst: PathBuf,
}

/// Builds batch items that put every source into `dest_dir` under its own
/// name (the `fs_transfer_items` case).
pub fn batch_items_into(sources: &[PathBuf], dest_dir: &Path) -> Result<Vec<BatchTransferItem>> {
    sources
        .iter()
        .map(|src| {
            let name = src
                .file_name()
                .ok_or_else(|| Error::InvalidPath(format!("{} has no file name", src.display())))?;
            Ok(BatchTransferItem {
                src: src.clone(),
                dst: dest_dir.join(name),
            })
        })
        .collect()
}

/// What will happen to one item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PlannedAction {
    /// Copy / move to `dst` (which is free).
    Transfer,
    /// Trash the existing `dst`, then copy / move.
    Overwrite,
    /// `dst` exists and the policy is `Skip`.
    SkipConflict,
    /// Moving an entry onto itself: nothing to do.
    SkipSameLocation,
    /// The source is a FIFO / device / socket, whose contents are never read.
    SkipSpecial,
}

impl PlannedAction {
    pub fn is_skip(self) -> bool {
        matches!(
            self,
            PlannedAction::SkipConflict
                | PlannedAction::SkipSameLocation
                | PlannedAction::SkipSpecial
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannedItem {
    pub src: PathBuf,
    /// The destination that was asked for.
    pub requested_dst: PathBuf,
    /// The destination that will be used (differs with `KeepBoth`).
    pub dst: PathBuf,
    pub action: PlannedAction,
    /// True if `requested_dst` was taken and a `KeepBoth` name was chosen.
    pub renamed: bool,
    /// Files (regular files + symlinks) under `src`, 0 when skipped.
    pub files: usize,
    /// Bytes of regular files under `src`, 0 when skipped.
    pub bytes: u64,
}

/// Result of [`plan_transfer`] (dry run).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransferPlan {
    pub mode: TransferMode,
    pub policy: ConflictPolicy,
    pub items: Vec<PlannedItem>,
    /// Requested destinations that already existed (or were claimed by an
    /// earlier item of the batch), in batch order, before resolution.
    /// Copies of an entry onto itself (auto `KeepBoth`) are not listed.
    pub conflicts: Vec<PathBuf>,
    pub files_total: usize,
    pub bytes_total: u64,
}

impl TransferPlan {
    /// With [`ConflictPolicy::Abort`], the first conflict as an error.
    pub fn check_abort(&self) -> Result<()> {
        match (self.policy, self.conflicts.first()) {
            (ConflictPolicy::Abort, Some(first)) => Err(Error::AlreadyExists(first.clone())),
            _ => Ok(()),
        }
    }

    /// IPC / MCP friendly view of the plan.
    pub fn report(&self) -> TransferPlanReport {
        TransferPlanReport {
            mode: self.mode,
            policy: self.policy,
            items: self
                .items
                .iter()
                .map(|i| PlannedItemReport {
                    src: PathRef::from_path(&i.src),
                    dst: PathRef::from_path(&i.dst),
                    action: i.action,
                    renamed: i.renamed,
                    files: i.files,
                    bytes: i.bytes,
                })
                .collect(),
            conflicts: self
                .conflicts
                .iter()
                .map(|p| PathRef::from_path(p))
                .collect(),
            files_total: self.files_total,
            bytes_total: self.bytes_total,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferPlanReport {
    pub mode: TransferMode,
    pub policy: ConflictPolicy,
    pub items: Vec<PlannedItemReport>,
    pub conflicts: Vec<PathRef>,
    pub files_total: usize,
    pub bytes_total: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedItemReport {
    pub src: PathRef,
    pub dst: PathRef,
    pub action: PlannedAction,
    pub renamed: bool,
    pub files: usize,
    pub bytes: u64,
}

// ---------------------------------------------------------------------------
// Planning (dry run)
// ---------------------------------------------------------------------------

/// Plans a batch transfer without writing anything.
///
/// Errors (before any write): missing source → `NotFound`, invalid
/// destination name → `InvalidName`, destination folder missing →
/// `NotFound` / `NotADirectory`, folder into itself → `InvalidPath`,
/// overwriting a folder that contains the source → `InvalidPath`, two items
/// overwriting the same destination → `InvalidPath`.
///
/// Conflicts do **not** fail planning, even with `Abort`; they are listed in
/// [`TransferPlan::conflicts`] and [`execute_plan`] refuses to start (see
/// [`TransferPlan::check_abort`]). Copying an entry onto itself (same folder,
/// same name) always uses `KeepBoth`, whatever the policy.
pub fn plan_transfer(
    items: &[BatchTransferItem],
    mode: TransferMode,
    policy: ConflictPolicy,
) -> Result<TransferPlan> {
    // Canonical sources, so that `Overwrite` can never trash a source or a
    // folder containing one (checked by identity, see `is_within`).
    let src_canon = items
        .iter()
        .map(|i| canonical_entry(&i.src))
        .collect::<Result<Vec<_>>>()?;
    let mut claimed: HashSet<ClaimKey> = HashSet::new();
    let mut planned = Vec::with_capacity(items.len());
    let mut conflicts = Vec::new();

    for item in items {
        let src = &item.src;
        let src_md = fs::symlink_metadata(src).map_err(|e| Error::io_at(src, e))?;
        let src_kind = FileKind::from_file_type(src_md.file_type());
        validate_path_name(&item.dst)?;
        let dst_name = item.dst.file_name().unwrap_or_default();
        let dst_parent = item
            .dst
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .ok_or_else(|| Error::InvalidPath(format!("{} has no parent", item.dst.display())))?;
        let parent_md = fs::metadata(dst_parent).map_err(|e| Error::io_at(dst_parent, e))?;
        if !parent_md.is_dir() {
            return Err(Error::NotADirectory(dst_parent.to_path_buf()));
        }
        let dst_parent_c = fs::canonicalize(dst_parent).map_err(|e| Error::io_at(dst_parent, e))?;
        let dst_exists = exists_no_follow(&item.dst)?;

        // Identity, not strings: the destination *is* the source (same path,
        // a case / normalization variant on a case-insensitive file system,
        // or another hard link to it).
        let onto_itself = dst_exists && same_entry(src, &item.dst);
        // `readme.md` → `README.md` on a case-insensitive file system.
        let case_rename = onto_itself
            && src.file_name() != item.dst.file_name()
            && is_case_variant(src, &item.dst);

        if src_kind == FileKind::Dir && !onto_itself && is_within(&dst_parent_c, src) {
            return Err(Error::InvalidPath(
                "cannot copy or move a folder into itself".into(),
            ));
        }

        let mut entry = PlannedItem {
            src: src.clone(),
            requested_dst: item.dst.clone(),
            dst: item.dst.clone(),
            action: PlannedAction::Transfer,
            renamed: false,
            files: 0,
            bytes: 0,
        };

        if mode == TransferMode::Move && onto_itself && !case_rename {
            entry.action = PlannedAction::SkipSameLocation;
            planned.push(entry);
            continue;
        }
        // FIFOs / devices / sockets and anything under /proc or /sys are
        // never read, for Copy *and* Move (a cross-device move would have to
        // read them). Decided before anything is trashed.
        if src_kind.is_special() || source_in_pseudo_fs(src, src_kind) {
            entry.action = PlannedAction::SkipSpecial;
            planned.push(entry);
            continue;
        }

        // A case-only move onto the same entry is a rename, not a conflict.
        let exists = dst_exists && !(mode == TransferMode::Move && case_rename);
        let key = claim_key(&dst_parent_c, dst_name);
        let claimed_by_batch = claimed.contains(&key);
        if exists || claimed_by_batch {
            // Copying an entry onto itself is resolved automatically and is
            // not reported as a conflict (so `Abort` does not refuse it).
            let effective = if mode == TransferMode::Copy && onto_itself && !claimed_by_batch {
                ConflictPolicy::KeepBoth
            } else {
                conflicts.push(item.dst.clone());
                policy
            };
            match effective {
                ConflictPolicy::Abort => {}
                ConflictPolicy::Skip => entry.action = PlannedAction::SkipConflict,
                ConflictPolicy::Overwrite => {
                    // An earlier item of this batch already writes here: the
                    // second one would trash the first one's output.
                    if claimed_by_batch {
                        return Err(Error::InvalidPath(format!(
                            "several items of the batch target {}",
                            item.dst.display()
                        )));
                    }
                    if src_canon.iter().any(|s| is_within(s, &item.dst)) {
                        return Err(Error::InvalidPath(format!(
                            "cannot overwrite {} because it is or contains a source",
                            item.dst.display()
                        )));
                    }
                    entry.action = PlannedAction::Overwrite;
                }
                ConflictPolicy::KeepBoth => {
                    entry.dst = keep_both_path(
                        &item.dst,
                        &dst_parent_c,
                        src_kind == FileKind::Dir,
                        &claimed,
                    )?;
                    entry.renamed = true;
                }
            }
        }

        if !entry.action.is_skip() {
            let (files, bytes) = tree_totals(src)?;
            entry.files = files;
            entry.bytes = bytes;
            claimed.insert(claim_key(
                &dst_parent_c,
                entry.dst.file_name().unwrap_or_default(),
            ));
        }
        planned.push(entry);
    }

    let files_total = planned.iter().map(|i| i.files).sum();
    let bytes_total = planned.iter().map(|i| i.bytes).sum();
    Ok(TransferPlan {
        mode,
        policy,
        items: planned,
        conflicts,
        files_total,
        bytes_total,
    })
}

/// Pseudo-FS check for a copy source. A symlink is only recreated, never
/// read, so for links the folder containing them is what matters.
fn source_in_pseudo_fs(src: &Path, kind: FileKind) -> bool {
    if kind == FileKind::Symlink {
        return src
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .is_some_and(is_in_pseudo_fs);
    }
    is_in_pseudo_fs(src)
}

/// Canonical parent + own name (a symlink itself is not resolved).
fn canonical_entry(path: &Path) -> Result<PathBuf> {
    let md = fs::symlink_metadata(path).map_err(|e| Error::io_at(path, e))?;
    if !md.file_type().is_symlink() {
        if let Ok(c) = fs::canonicalize(path) {
            return Ok(c);
        }
    }
    match (
        path.parent().filter(|p| !p.as_os_str().is_empty()),
        path.file_name(),
    ) {
        (Some(parent), Some(name)) => Ok(fs::canonicalize(parent)
            .map_err(|e| Error::io_at(parent, e))?
            .join(name)),
        (None, Some(name)) => Ok(std::env::current_dir().map_err(Error::Io)?.join(name)),
        _ => fs::canonicalize(path).map_err(|e| Error::io_at(path, e)),
    }
}

/// Splits `name` into stem and extension for `KeepBoth` numbering.
/// Folders and dotfiles without another dot keep the whole name as stem.
pub(crate) fn split_for_numbering(name: &str, is_dir: bool) -> (&str, Option<&str>) {
    if is_dir {
        return (name, None);
    }
    let body_start = usize::from(name.starts_with('.'));
    match name[body_start..].rfind('.') {
        Some(i) if body_start + i + 1 < name.len() => {
            let i = body_start + i;
            (&name[..i], Some(&name[i + 1..]))
        }
        _ => (name, None),
    }
}

/// Key of a planned destination: canonical parent + folded name. Folding
/// (NFC + lowercase) is conservative: on case-sensitive file systems two
/// case variants are treated as colliding too. Non-UTF-8 names are kept as
/// raw bytes (no lossy conversion).
type ClaimKey = (PathBuf, OsString);

fn claim_key(parent_c: &Path, name: &OsStr) -> ClaimKey {
    let folded = match name.to_str() {
        Some(s) => OsString::from(fold_name(s)),
        None => name.to_os_string(),
    };
    (parent_c.to_path_buf(), folded)
}

/// `Ok(true)` if something (even a broken symlink) exists at `path`,
/// `Ok(false)` only on `NotFound`; other errors are propagated.
pub(crate) fn exists_no_follow(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(Error::io_at(path, e)),
    }
}

/// Longest prefix of `s` that fits in `max` bytes, cut on a char boundary.
fn truncate_on_char_boundary(s: &str, max: usize) -> &str {
    if s.len() <= max {
        return s;
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// Longest allowed file name in bytes (`NAME_MAX`; also ≥ the UTF-16
/// length, so it is safe for Windows' 255-unit limit).
const MAX_NAME_BYTES: usize = 255;

/// First free `stem (N).ext` next to `dst`. Only `NotFound` counts as free;
/// the stem is shortened so the candidate stays within 255 bytes.
fn keep_both_path(
    dst: &Path,
    parent_c: &Path,
    is_dir: bool,
    claimed: &HashSet<ClaimKey>,
) -> Result<PathBuf> {
    let parent = dst.parent().unwrap_or_else(|| Path::new(""));
    let name = dst
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let (stem, ext) = split_for_numbering(&name, is_dir);
    for n in 1..=MAX_KEEP_BOTH {
        let suffix = match ext {
            Some(ext) => format!(" ({n}).{ext}"),
            None => format!(" ({n})"),
        };
        let room = MAX_NAME_BYTES.saturating_sub(suffix.len());
        let stem = truncate_on_char_boundary(stem, room);
        if stem.is_empty() {
            return Err(Error::InvalidName(format!(
                "{name:?} is too long to number"
            )));
        }
        let candidate = format!("{stem}{suffix}");
        let path = parent.join(&candidate);
        if claimed.contains(&claim_key(parent_c, OsStr::new(&candidate))) {
            continue;
        }
        if !exists_no_follow(&path)? {
            return Ok(path);
        }
    }
    Err(Error::AlreadyExists(dst.to_path_buf()))
}

/// (files, bytes) under `path` without following symlinks. Special files
/// count as nothing (they are skipped when copying).
fn tree_totals(path: &Path) -> Result<(usize, u64)> {
    let md = fs::symlink_metadata(path).map_err(|e| Error::io_at(path, e))?;
    match FileKind::from_file_type(md.file_type()) {
        FileKind::File => Ok((1, md.len())),
        FileKind::Symlink => Ok((1, 0)),
        FileKind::Dir if is_in_pseudo_fs(path) => Ok((0, 0)),
        FileKind::Dir => {
            let mut files = 0;
            let mut bytes = 0;
            for child in fs::read_dir(path).map_err(|e| Error::io_at(path, e))? {
                let child = child.map_err(|e| Error::io_at(path, e))?;
                let (f, b) = tree_totals(&child.path())?;
                files += f;
                bytes += b;
            }
            Ok((files, bytes))
        }
        _ => Ok((0, 0)),
    }
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

/// Hooks for [`execute_plan`].
pub struct TransferControl<'a> {
    /// Copied into every [`TransferProgress`].
    pub job_id: u64,
    /// Set to `true` from another thread to cancel. Checked before each item
    /// and before each 256 KB chunk.
    pub cancel: &'a AtomicBool,
    /// Where `Overwrite` sends the replaced entries.
    pub trash: &'a dyn TrashBackend,
    /// Called at the start of each file, after each chunk, and once with
    /// `finished: true` when the job ends (successfully or not).
    pub on_progress: &'a mut dyn FnMut(&TransferProgress),
}

/// What a transfer actually did. Filled incrementally, so it is accurate
/// even when [`execute_plan`] returns an error (including `Cancelled`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TransferOutcome {
    /// Top-level entries created by copying (also cross-device moves that
    /// could not remove their source). May be partial folders after an error.
    pub created: Vec<PathBuf>,
    /// `(from, to)` pairs that were moved.
    pub moved: Vec<(PathBuf, PathBuf)>,
    /// Sources (or special files inside folders) that were not transferred.
    pub skipped: Vec<PathBuf>,
    /// Existing destinations that `Overwrite` sent to the trash.
    pub trashed: Vec<TrashedItem>,
    pub files_done: usize,
    pub bytes_done: u64,
}

impl TransferOutcome {
    /// Reversible ops to record in the journal. Trash restores come first so
    /// that Undo (which runs in reverse) puts them back last, after the new
    /// entries have been moved away.
    pub fn journal_ops(&self) -> Vec<ReversibleOp> {
        let mut ops =
            Vec::with_capacity(self.trashed.len() + self.created.len() + self.moved.len());
        ops.extend(self.trashed.iter().map(|t| ReversibleOp::Trashed {
            original: t.original.clone(),
            trash_id: t.id.clone(),
        }));
        ops.extend(
            self.created
                .iter()
                .map(|p| ReversibleOp::Created { path: p.clone() }),
        );
        ops.extend(self.moved.iter().map(|(from, to)| ReversibleOp::Moved {
            from: from.clone(),
            to: to.clone(),
        }));
        ops
    }

    pub fn is_empty(&self) -> bool {
        self.created.is_empty() && self.moved.is_empty() && self.trashed.is_empty()
    }
}

/// Plans and executes in one go. See [`plan_transfer`] and [`execute_plan`].
pub fn transfer_items(
    items: &[BatchTransferItem],
    mode: TransferMode,
    policy: ConflictPolicy,
    ctl: &mut TransferControl<'_>,
    outcome: &mut TransferOutcome,
) -> Result<TransferPlan> {
    let plan = plan_transfer(items, mode, policy)?;
    execute_plan(&plan, ctl, outcome)?;
    Ok(plan)
}

/// Executes a plan from [`plan_transfer`].
///
/// - `Abort` with conflicts → [`Error::AlreadyExists`] before any write.
/// - Symlinks are recreated, never followed. Special files are skipped.
/// - `Move` uses `fs::rename`, falling back to copy + source removal only on
///   cross-device errors; the source is removed only if every file of that
///   item was copied and the job was not cancelled.
/// - On cancel, the half-written file is deleted and [`Error::Cancelled`] is
///   returned; completed files stay (and are listed in `outcome`).
pub fn execute_plan(
    plan: &TransferPlan,
    ctl: &mut TransferControl<'_>,
    outcome: &mut TransferOutcome,
) -> Result<()> {
    execute_plan_with(plan, ctl, outcome, &|a, b| fs::rename(a, b))
}

/// [`execute_plan`] with an injectable `rename` (tests force the
/// cross-device fallback with it).
fn execute_plan_with(
    plan: &TransferPlan,
    ctl: &mut TransferControl<'_>,
    outcome: &mut TransferOutcome,
    rename: RenameFn<'_>,
) -> Result<()> {
    plan.check_abort()?;
    let mut ex = Executor {
        ctl,
        files_total: plan.files_total,
        bytes_total: plan.bytes_total,
        files_done: 0,
        bytes_done: 0,
        current: String::new(),
        buf: Vec::new(),
        strict_length: false,
    };
    let result = plan
        .items
        .iter()
        .try_for_each(|item| ex.run_item(plan.mode, item, outcome, rename));
    outcome.files_done = ex.files_done;
    outcome.bytes_done = ex.bytes_done;
    ex.emit(true);
    result
}

struct Executor<'c, 'a> {
    ctl: &'c mut TransferControl<'a>,
    files_total: usize,
    bytes_total: u64,
    files_done: usize,
    bytes_done: u64,
    current: String,
    /// Require that each copied file has exactly the length reported by its
    /// open handle (set while a cross-device move will delete the source).
    strict_length: bool,
    buf: Vec<u8>,
}

type RenameFn<'r> = &'r dyn Fn(&Path, &Path) -> io::Result<()>;

impl Executor<'_, '_> {
    fn emit(&mut self, finished: bool) {
        let p = TransferProgress {
            job_id: self.ctl.job_id,
            current_name: self.current.clone(),
            files_done: self.files_done,
            files_total: self.files_total,
            bytes_done: self.bytes_done,
            bytes_total: self.bytes_total,
            finished,
        };
        (self.ctl.on_progress)(&p);
    }

    fn check_cancel(&self) -> Result<()> {
        if self.ctl.cancel.load(Ordering::Relaxed) {
            Err(Error::Cancelled)
        } else {
            Ok(())
        }
    }

    fn run_item(
        &mut self,
        mode: TransferMode,
        item: &PlannedItem,
        outcome: &mut TransferOutcome,
        rename: RenameFn<'_>,
    ) -> Result<()> {
        if item.action.is_skip() {
            outcome.skipped.push(item.src.clone());
            return Ok(());
        }
        self.check_cancel()?;
        self.current = display_name(&item.src);

        let mut trashed_here = Vec::new();
        if item.action == PlannedAction::Overwrite && exists_no_follow(&item.dst)? {
            trashed_here = self.ctl.trash.trash(std::slice::from_ref(&item.dst))?;
            outcome.trashed.extend(trashed_here.iter().cloned());
        }

        let result = match mode {
            TransferMode::Copy => {
                let mut created = false;
                let r = self.copy_tree(&item.src, &item.dst, &mut created, outcome);
                if created {
                    outcome.created.push(item.dst.clone());
                }
                r
            }
            TransferMode::Move => self.move_item(item, outcome, rename),
        };

        // The replacement failed and left nothing at `dst`: put the trashed
        // original back right away. If that fails it stays in
        // `outcome.trashed`, so journaling the outcome keeps it undoable.
        if result.is_err() && matches!(exists_no_follow(&item.dst), Ok(false)) {
            for t in trashed_here {
                if self.ctl.trash.restore(&t).is_ok() {
                    if let Some(i) = outcome.trashed.iter().position(|x| x == &t) {
                        outcome.trashed.remove(i);
                    }
                }
            }
        }
        result
    }

    fn move_item(
        &mut self,
        item: &PlannedItem,
        outcome: &mut TransferOutcome,
        rename: RenameFn<'_>,
    ) -> Result<()> {
        let (src, dst) = (&item.src, &item.dst);
        if fs::symlink_metadata(dst).is_ok() && !is_case_variant(src, dst) {
            return Err(Error::AlreadyExists(dst.clone()));
        }
        match rename(src, dst) {
            Ok(()) => {
                self.files_done += item.files;
                self.bytes_done += item.bytes;
                self.emit(false);
                outcome.moved.push((src.clone(), dst.clone()));
                Ok(())
            }
            Err(e) if is_cross_device(&e) => self.move_across_devices(src, dst, outcome),
            Err(e) => Err(Error::io_at(src, e)),
        }
    }

    /// Copy + remove fallback for moves across devices.
    ///
    /// - On error / cancel the partial copy is removed (it only duplicates a
    ///   source that still exists); if that cleanup fails, the copy is
    ///   listed in `outcome.created` so it can still be undone.
    /// - If special files had to be skipped, the source is kept and the
    ///   result is recorded as a copy.
    /// - The source is removed only after everything was copied.
    fn move_across_devices(
        &mut self,
        src: &Path,
        dst: &Path,
        outcome: &mut TransferOutcome,
    ) -> Result<()> {
        let skipped_before = outcome.skipped.len();
        let mut created = false;
        // The source will be deleted: every copied file must be complete.
        let previous_strict = std::mem::replace(&mut self.strict_length, true);
        let copied = self.copy_tree(src, dst, &mut created, outcome);
        self.strict_length = previous_strict;
        let copied = copied.and_then(|()| self.check_cancel());
        if let Err(e) = copied {
            if created && remove_tree(dst).is_err() {
                outcome.created.push(dst.to_path_buf());
            }
            return Err(e);
        }
        if outcome.skipped.len() != skipped_before {
            if created {
                outcome.created.push(dst.to_path_buf());
            }
            return Ok(());
        }
        if let Err(e) = remove_tree(src) {
            if created {
                outcome.created.push(dst.to_path_buf());
            }
            return Err(e);
        }
        outcome.moved.push((src.to_path_buf(), dst.to_path_buf()));
        Ok(())
    }

    /// Recursively copies `src` to the free path `dst` without following
    /// symlinks. `created` is set once `dst` exists in a state worth keeping
    /// (a folder, or a completely written file).
    fn copy_tree(
        &mut self,
        src: &Path,
        dst: &Path,
        created: &mut bool,
        outcome: &mut TransferOutcome,
    ) -> Result<()> {
        let md = fs::symlink_metadata(src).map_err(|e| Error::io_at(src, e))?;
        match FileKind::from_file_type(md.file_type()) {
            FileKind::Symlink => {
                self.check_cancel()?;
                copy_symlink(src, dst, &md)?;
                *created = true;
                self.files_done += 1;
                self.current = display_name(src);
                self.emit(false);
                Ok(())
            }
            FileKind::Dir if is_in_pseudo_fs(src) => {
                outcome.skipped.push(src.to_path_buf());
                Ok(())
            }
            FileKind::Dir => {
                self.check_cancel()?;
                fs::create_dir(dst).map_err(|e| Error::io_at(dst, e))?;
                *created = true;
                let entries = fs::read_dir(src).map_err(|e| Error::io_at(src, e))?;
                for child in entries {
                    let child = child.map_err(|e| Error::io_at(src, e))?;
                    let mut child_created = false;
                    self.copy_tree(
                        &child.path(),
                        &dst.join(child.file_name()),
                        &mut child_created,
                        outcome,
                    )?;
                }
                // Applied last so that a read-only folder can still be filled.
                let _ = fs::set_permissions(dst, md.permissions());
                Ok(())
            }
            FileKind::File => {
                self.copy_file(src, dst, &md)?;
                *created = true;
                Ok(())
            }
            _ => {
                outcome.skipped.push(src.to_path_buf());
                Ok(())
            }
        }
    }

    fn copy_file(&mut self, src: &Path, dst: &Path, md: &fs::Metadata) -> Result<()> {
        self.check_cancel()?;
        self.current = display_name(src);
        self.emit(false);
        let mut input = open_source_file(src)?;
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dst)
            .map_err(|e| Error::io_at(dst, e))?;
        if self.buf.len() != COPY_BUFFER_SIZE {
            self.buf = vec![0; COPY_BUFFER_SIZE];
        }
        let strict = self.strict_length;
        let result = (|| -> Result<()> {
            let mut copied: u64 = 0;
            loop {
                self.check_cancel()?;
                let n = match input.read(&mut self.buf) {
                    Ok(0) => break,
                    Ok(n) => n,
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                    Err(e) => return Err(Error::io_at(src, e)),
                };
                output
                    .write_all(&self.buf[..n])
                    .map_err(|e| Error::io_at(dst, e))?;
                self.bytes_done += n as u64;
                copied += n as u64;
                self.emit(false);
            }
            output.flush().map_err(|e| Error::io_at(dst, e))?;
            if strict {
                let expected = input.metadata().map_err(|e| Error::io_at(src, e))?.len();
                check_copied_len(src, copied, expected)?;
            }
            Ok(())
        })();
        if let Err(e) = result {
            drop(output);
            let _ = fs::remove_file(dst);
            return Err(e);
        }
        if let Ok(modified) = md.modified() {
            let _ = output.set_modified(modified);
        }
        drop(output);
        let _ = fs::set_permissions(dst, md.permissions());
        self.files_done += 1;
        self.emit(false);
        Ok(())
    }
}

/// Opens a copy source without following a symlink and without blocking
/// (in case it was swapped for a FIFO / device after the metadata check),
/// then re-checks on the open handle that it is a regular file.
///
/// On Windows the file is opened **without** `FILE_FLAG_OPEN_REPARSE_POINT`:
/// regular files backed by non-symlink reparse points (WOF / CompactOS,
/// OneDrive / iCloud placeholders, NTFS Dedup) must go through their
/// minifilter, otherwise the raw stub (zeroes) would be read. Symlink-swap
/// protection comes from comparing the identity of the opened handle with
/// the no-follow identity of the path: a swapped-in symlink / junction has
/// its own identity, a WOF / cloud / dedup file keeps the same MFT entry.
fn open_source_file(path: &Path) -> Result<File> {
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    }
    let file = opts.open(path).map_err(|e| Error::io_at(path, e))?;
    let md = file.metadata().map_err(|e| Error::io_at(path, e))?;
    let not_copied = |why: &str| Error::Other(format!("{} {why}; not copied", path.display()));
    if !md.is_file() {
        return Err(not_copied("is no longer a regular file"));
    }
    #[cfg(any(unix, windows))]
    {
        let opened = opened_identity(&file);
        if opened.is_none() || opened != file_identity(path) {
            return Err(not_copied(
                "changed while being opened (or its identity is unknown)",
            ));
        }
    }
    Ok(file)
}

/// Fails if fewer / more bytes were copied than the source handle reports.
fn check_copied_len(src: &Path, copied: u64, expected: u64) -> Result<()> {
    if copied == expected {
        return Ok(());
    }
    Err(Error::Other(format!(
        "{}: copied {copied} bytes but the file has {expected}; the source was kept",
        src.display()
    )))
}

fn display_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| p.to_string_lossy().into_owned())
}

/// Recreates the symlink `src` at `dst` (the link text, not the target).
fn copy_symlink(src: &Path, dst: &Path, md: &fs::Metadata) -> Result<()> {
    let target = fs::read_link(src).map_err(|e| Error::io_at(src, e))?;
    make_symlink(&target, dst, md)
}

#[cfg(unix)]
fn make_symlink(target: &Path, dst: &Path, _md: &fs::Metadata) -> Result<()> {
    std::os::unix::fs::symlink(target, dst).map_err(|e| Error::io_at(dst, e))
}

#[cfg(windows)]
fn make_symlink(target: &Path, dst: &Path, md: &fs::Metadata) -> Result<()> {
    use std::os::windows::fs::FileTypeExt;
    const ERROR_PRIVILEGE_NOT_HELD: i32 = 1314;
    let r = if md.file_type().is_symlink_dir() {
        std::os::windows::fs::symlink_dir(target, dst)
    } else {
        std::os::windows::fs::symlink_file(target, dst)
    };
    r.map_err(|e| {
        if e.raw_os_error() == Some(ERROR_PRIVILEGE_NOT_HELD) {
            Error::Unsupported("creating symbolic links requires Developer Mode or administrator rights on Windows")
        } else {
            Error::io_at(dst, e)
        }
    })
}

#[cfg(not(any(unix, windows)))]
fn make_symlink(_target: &Path, _dst: &Path, _md: &fs::Metadata) -> Result<()> {
    Err(Error::Unsupported("copying symbolic links"))
}

/// Removes `path`; a symlink is removed itself, never its target.
fn remove_tree(path: &Path) -> Result<()> {
    let md = fs::symlink_metadata(path).map_err(|e| Error::io_at(path, e))?;
    // A directory symlink / junction on Windows reports `is_dir() == false`
    // but must be removed with `RemoveDirectory` (removes only the link).
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileTypeExt;
        if md.file_type().is_symlink_dir() {
            return fs::remove_dir(path).map_err(|e| Error::io_at(path, e));
        }
    }
    if md.is_dir() {
        fs::remove_dir_all(path).map_err(|e| Error::io_at(path, e))
    } else {
        fs::remove_file(path).map_err(|e| Error::io_at(path, e))
    }
}

/// `EXDEV` on Unix, `ERROR_NOT_SAME_DEVICE` on Windows.
pub(crate) fn is_cross_device(e: &io::Error) -> bool {
    if e.kind() == io::ErrorKind::CrossesDevices {
        return true;
    }
    #[cfg(unix)]
    if e.raw_os_error() == Some(libc::EXDEV) {
        return true;
    }
    #[cfg(windows)]
    if e.raw_os_error() == Some(17) {
        return true;
    }
    false
}

/// Moves `src` to the free path `dst` (rename, or copy + remove across
/// devices) without progress. Used by Undo. Never overwrites.
pub(crate) fn move_path(src: &Path, dst: &Path) -> Result<()> {
    if fs::symlink_metadata(dst).is_ok() && !is_case_variant(src, dst) {
        return Err(Error::AlreadyExists(dst.to_path_buf()));
    }
    match fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(e) if is_cross_device(&e) => {
            let cancel = AtomicBool::new(false);
            let trash = NoTrash;
            let mut sink = |_: &TransferProgress| {};
            let mut ctl = TransferControl {
                job_id: 0,
                cancel: &cancel,
                trash: &trash,
                on_progress: &mut sink,
            };
            let mut ex = Executor {
                ctl: &mut ctl,
                files_total: 0,
                bytes_total: 0,
                files_done: 0,
                bytes_done: 0,
                current: String::new(),
                buf: Vec::new(),
                strict_length: false,
            };
            let mut outcome = TransferOutcome::default();
            ex.move_across_devices(src, dst, &mut outcome)?;
            if outcome.moved.is_empty() {
                // Special files were skipped, so the source was kept: drop
                // our partial duplicate and refuse.
                if outcome.created.iter().any(|p| p == dst) {
                    let _ = remove_tree(dst);
                }
                return Err(Error::InvalidPath(format!(
                    "{} contains special files that cannot be moved across devices",
                    src.display()
                )));
            }
            Ok(())
        }
        Err(e) => Err(Error::io_at(src, e)),
    }
}

/// Backend for internal moves that never overwrite.
struct NoTrash;

impl TrashBackend for NoTrash {
    fn trash(&self, _paths: &[PathBuf]) -> Result<Vec<TrashedItem>> {
        Err(Error::Trash("trash is not available here".into()))
    }
    fn restore(&self, _item: &TrashedItem) -> Result<()> {
        Err(Error::Trash("trash is not available here".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::fs::trash::DirTrash;

    #[test]
    fn basic_names() {
        for bad in ["", ".", "..", "a/b", "a\0b"] {
            assert_eq!(
                validate_entry_name(bad).unwrap_err().code(),
                "invalid_name",
                "{bad:?}"
            );
        }
        assert!(validate_entry_name(&"x".repeat(256)).is_err());
        for ok in ["a", ".bashrc", "日本語.txt", "a b", "..hidden"] {
            validate_entry_name(ok).unwrap();
        }
    }

    #[test]
    fn portable_names_reject_windows_rules_everywhere() {
        for bad in [
            "a\\b",
            "a<b",
            "a>b",
            "a:b",
            "a\"b",
            "a|b",
            "a?b",
            "a*b",
            "tab\there",
            "CON",
            "con.txt",
            "Nul",
            "aux.tar.gz",
            "COM1",
            "lpt9.log",
            "trailing ",
            "trailing.",
            "CON .txt",
        ] {
            assert_eq!(
                validate_portable_entry_name(bad).unwrap_err().code(),
                "invalid_name",
                "{bad:?}"
            );
        }
        for ok in [
            "COM0", "COM10", "console", "LPT", "a.b", ".bashrc", "con-fig",
        ] {
            validate_portable_entry_name(ok).unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn unix_allows_windows_only_characters() {
        for ok in ["a:b", "what?", "aux.c", "back\\slash", "CON"] {
            validate_entry_name(ok).unwrap();
        }
    }

    #[cfg(windows)]
    #[test]
    fn windows_enforces_portable_rules() {
        for bad in ["a:b", "what?", "aux.c", "back\\slash", "CON", "x."] {
            assert!(validate_entry_name(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn numbering_split() {
        assert_eq!(
            split_for_numbering("notes.txt", false),
            ("notes", Some("txt"))
        );
        assert_eq!(split_for_numbering(".bashrc", false), (".bashrc", None));
        assert_eq!(
            split_for_numbering(".config.toml", false),
            (".config", Some("toml"))
        );
        assert_eq!(
            split_for_numbering("archive.tar.gz", false),
            ("archive.tar", Some("gz"))
        );
        assert_eq!(split_for_numbering("Makefile", false), ("Makefile", None));
        assert_eq!(split_for_numbering("trailing.", false), ("trailing.", None));
        assert_eq!(split_for_numbering("my.dir", true), ("my.dir", None));
    }

    #[test]
    fn cross_device_detection() {
        assert!(is_cross_device(&io::Error::from(
            io::ErrorKind::CrossesDevices
        )));
        assert!(!is_cross_device(&io::Error::from(io::ErrorKind::NotFound)));
        #[cfg(unix)]
        assert!(is_cross_device(&io::Error::from_raw_os_error(libc::EXDEV)));
        #[cfg(windows)]
        assert!(is_cross_device(&io::Error::from_raw_os_error(17)));
    }

    /// Forces the cross-device fallback with a rename that always fails.
    #[test]
    fn move_falls_back_to_copy_and_remove_across_devices() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("src");
        fs::create_dir(&src).unwrap();
        fs::write(src.join("a.txt"), vec![7u8; COPY_BUFFER_SIZE + 10]).unwrap();
        fs::create_dir(src.join("sub")).unwrap();
        fs::write(src.join("sub/b.txt"), b"b").unwrap();
        let dest = tmp.path().join("dest");
        fs::create_dir(&dest).unwrap();

        let items = batch_items_into(std::slice::from_ref(&src), &dest).unwrap();
        let plan = plan_transfer(&items, TransferMode::Move, ConflictPolicy::Abort).unwrap();
        assert_eq!(plan.files_total, 2);

        let trash = DirTrash::new(tmp.path().join(".trash")).unwrap();
        let cancel = AtomicBool::new(false);
        let mut events = Vec::new();
        let mut on_progress = |p: &TransferProgress| events.push(p.clone());
        let mut ctl = TransferControl {
            job_id: 9,
            cancel: &cancel,
            trash: &trash,
            on_progress: &mut on_progress,
        };
        let mut outcome = TransferOutcome::default();
        let mut ex = Executor {
            ctl: &mut ctl,
            files_total: plan.files_total,
            bytes_total: plan.bytes_total,
            files_done: 0,
            bytes_done: 0,
            current: String::new(),
            buf: Vec::new(),
            strict_length: false,
        };
        let exdev = |_: &Path, _: &Path| Err(io::Error::from(io::ErrorKind::CrossesDevices));
        ex.run_item(TransferMode::Move, &plan.items[0], &mut outcome, &exdev)
            .unwrap();
        assert_eq!(ex.bytes_done, plan.bytes_total);
        assert!(!src.exists());
        assert_eq!(fs::read(dest.join("src/sub/b.txt")).unwrap(), b"b");
        assert_eq!(outcome.moved, vec![(src.clone(), dest.join("src"))]);
        assert!(outcome.created.is_empty());
        assert!(events.iter().all(|e| e.job_id == 9));
    }

    // --- Audit round 1 regressions -------------------------------------

    fn exdev(_: &Path, _: &Path) -> io::Result<()> {
        Err(io::Error::from(io::ErrorKind::CrossesDevices))
    }

    /// Runs `plan` through the cross-device fallback, cancelling once more
    /// than `cancel_after` bytes were written.
    fn run_exdev_with_cancel(
        plan: &TransferPlan,
        trash: &DirTrash,
        cancel_after: u64,
    ) -> (Result<()>, TransferOutcome) {
        let cancel = AtomicBool::new(false);
        let mut on_progress = |p: &TransferProgress| {
            if p.bytes_done > cancel_after {
                cancel.store(true, Ordering::Relaxed);
            }
        };
        let mut ctl = TransferControl {
            job_id: 1,
            cancel: &cancel,
            trash,
            on_progress: &mut on_progress,
        };
        let mut outcome = TransferOutcome::default();
        let r = execute_plan_with(plan, &mut ctl, &mut outcome, &exdev);
        (r, outcome)
    }

    /// L-4: cancel in the middle of a streamed file during the EXDEV
    /// fallback: the partial copy is removed and the source is kept.
    #[test]
    fn cancel_during_cross_device_move_removes_partial_copy_and_keeps_source() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("src");
        fs::create_dir(&src).unwrap();
        fs::write(src.join("a-small.txt"), b"small").unwrap();
        fs::write(src.join("b-big.bin"), vec![1u8; 3 * COPY_BUFFER_SIZE]).unwrap();
        let dest = tmp.path().join("dest");
        fs::create_dir(&dest).unwrap();
        let trash = DirTrash::new(tmp.path().join(".trash")).unwrap();

        let items = batch_items_into(std::slice::from_ref(&src), &dest).unwrap();
        let plan = plan_transfer(&items, TransferMode::Move, ConflictPolicy::Abort).unwrap();
        let (r, outcome) = run_exdev_with_cancel(&plan, &trash, COPY_BUFFER_SIZE as u64);
        assert!(matches!(r, Err(Error::Cancelled)));
        assert!(!dest.join("src").exists(), "partial copy removed");
        assert_eq!(fs::read(src.join("a-small.txt")).unwrap(), b"small");
        assert_eq!(
            fs::metadata(src.join("b-big.bin")).unwrap().len(),
            3 * COPY_BUFFER_SIZE as u64
        );
        assert!(outcome.is_empty(), "{outcome:?}");

        // Single file: same guarantees.
        let file = src.join("b-big.bin");
        let items = batch_items_into(std::slice::from_ref(&file), &dest).unwrap();
        let plan = plan_transfer(&items, TransferMode::Move, ConflictPolicy::Abort).unwrap();
        let (r, outcome) = run_exdev_with_cancel(&plan, &trash, 10);
        assert!(matches!(r, Err(Error::Cancelled)));
        assert!(!dest.join("b-big.bin").exists());
        assert!(file.exists());
        assert!(outcome.is_empty());
    }

    /// M-3: an Overwrite whose replacement fails (here: cancelled during the
    /// cross-device fallback) puts the trashed destination back.
    #[test]
    fn failed_overwrite_restores_the_trashed_destination() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("src");
        fs::create_dir(&src).unwrap();
        let file = src.join("report.bin");
        fs::write(&file, vec![2u8; 2 * COPY_BUFFER_SIZE]).unwrap();
        let dest = tmp.path().join("dest");
        fs::create_dir(&dest).unwrap();
        fs::write(dest.join("report.bin"), b"original").unwrap();
        let trash = DirTrash::new(tmp.path().join(".trash")).unwrap();

        let items = batch_items_into(std::slice::from_ref(&file), &dest).unwrap();
        let plan = plan_transfer(&items, TransferMode::Move, ConflictPolicy::Overwrite).unwrap();
        assert_eq!(plan.items[0].action, PlannedAction::Overwrite);
        let (r, outcome) = run_exdev_with_cancel(&plan, &trash, 10);
        assert!(matches!(r, Err(Error::Cancelled)));
        assert_eq!(fs::read(dest.join("report.bin")).unwrap(), b"original");
        assert!(file.exists());
        assert!(trash.is_empty(), "restored from the trash");
        assert!(outcome.is_empty(), "{outcome:?}");
    }

    /// M-3: a top-level FIFO is skipped for Move too, before anything is
    /// trashed, and nothing is reported as created.
    #[cfg(unix)]
    #[test]
    fn special_source_is_skipped_for_move_before_trashing() {
        let tmp = tempfile::tempdir().unwrap();
        let fifo = tmp.path().join("pipe");
        let c = std::ffi::CString::new(fifo.to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o644) }, 0);
        let dest = tmp.path().join("dest");
        fs::create_dir(&dest).unwrap();
        fs::write(dest.join("pipe"), b"keep me").unwrap();
        let trash = DirTrash::new(tmp.path().join(".trash")).unwrap();

        let items = batch_items_into(std::slice::from_ref(&fifo), &dest).unwrap();
        let plan = plan_transfer(&items, TransferMode::Move, ConflictPolicy::Overwrite).unwrap();
        assert_eq!(plan.items[0].action, PlannedAction::SkipSpecial);
        let (r, outcome) = run_exdev_with_cancel(&plan, &trash, u64::MAX);
        r.unwrap();
        assert_eq!(fs::read(dest.join("pipe")).unwrap(), b"keep me");
        assert!(trash.is_empty());
        assert!(outcome.created.is_empty());
        assert_eq!(outcome.skipped, vec![fifo]);
    }

    /// M-2: the source is re-checked on the open handle, without blocking on
    /// FIFOs and without following symlinks.
    #[cfg(unix)]
    #[test]
    fn open_source_refuses_fifos_and_symlinks_without_blocking() {
        let tmp = tempfile::tempdir().unwrap();
        let fifo = tmp.path().join("pipe");
        let c = std::ffi::CString::new(fifo.to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o644) }, 0);
        assert!(open_source_file(&fifo).is_err());

        let real = tmp.path().join("real.txt");
        fs::write(&real, b"r").unwrap();
        let link = tmp.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert!(open_source_file(&link).is_err(), "O_NOFOLLOW");
        assert!(open_source_file(&real).is_ok());
    }

    /// M-2: files under /proc are never read, but a symlink pointing there
    /// is still copied as a link.
    #[cfg(target_os = "linux")]
    #[test]
    fn pseudo_fs_sources_are_skipped() {
        let status = Path::new("/proc/self/status");
        if !status.exists() {
            eprintln!("skipped: no /proc");
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let items = [BatchTransferItem {
            src: status.to_path_buf(),
            dst: tmp.path().join("status"),
        }];
        for mode in [TransferMode::Copy, TransferMode::Move] {
            let plan = plan_transfer(&items, mode, ConflictPolicy::Abort).unwrap();
            assert_eq!(plan.items[0].action, PlannedAction::SkipSpecial);
            assert_eq!(plan.files_total, 0);
        }
        let link = tmp.path().join("to-proc");
        std::os::unix::fs::symlink(status, &link).unwrap();
        let items = [BatchTransferItem {
            src: link,
            dst: tmp.path().join("copied-link"),
        }];
        let plan = plan_transfer(&items, TransferMode::Copy, ConflictPolicy::Abort).unwrap();
        assert_eq!(plan.items[0].action, PlannedAction::Transfer);
    }

    /// H-1: distinct files are never "case variants", whatever their names.
    #[test]
    fn case_variant_requires_real_identity() {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("a.txt");
        fs::write(&a, b"a").unwrap();
        assert!(is_case_variant(&a, &a));
        assert!(same_entry(&a, &a));
        assert!(!same_entry(&a, &tmp.path().join("missing")));

        let upper = tmp.path().join("A.txt");
        if upper.exists() {
            // Case-insensitive file system: same entry.
            assert!(is_case_variant(&a, &upper));
        } else {
            fs::write(&upper, b"A").unwrap();
            assert!(!is_case_variant(&a, &upper), "two distinct files");
        }

        // NFC vs NFD names: distinct files on normalization-sensitive file
        // systems (ext4, NTFS); one file on APFS.
        let nfc = tmp.path().join("caf\u{e9}.txt");
        let nfd = tmp.path().join("cafe\u{301}.txt");
        fs::write(&nfc, b"nfc").unwrap();
        if nfd.exists() {
            assert!(is_case_variant(&nfc, &nfd));
        } else {
            fs::write(&nfd, b"nfd").unwrap();
            assert!(!is_case_variant(&nfc, &nfd));
            assert!(!is_case_variant(&nfd, &nfc));
        }
    }

    /// H-1: non-UTF-8 names never qualify (no lossy comparison).
    #[cfg(unix)]
    #[test]
    fn non_utf8_names_are_never_case_variants() {
        use std::os::unix::ffi::OsStrExt;
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join(OsStr::from_bytes(b"x\xff"));
        let b = tmp.path().join(OsStr::from_bytes(b"x\xfe"));
        if let Err(e) = fs::write(&a, b"a") {
            eprintln!("skipped: file system rejects non-UTF-8 names: {e}");
            return;
        }
        if fs::symlink_metadata(&a).is_err() {
            eprintln!("skipped: environment rejects non-UTF-8 paths in stat(2)");
            return;
        }
        fs::write(&b, b"b").unwrap();
        assert!(!is_case_variant(&a, &b));
    }

    /// L-2: numbering never produces names over 255 bytes, cutting the stem
    /// on a char boundary.
    #[test]
    fn keep_both_truncates_long_names_on_char_boundaries() {
        let tmp = tempfile::tempdir().unwrap();
        let parent_c = fs::canonicalize(tmp.path()).unwrap();
        let long = format!("{}.txt", "\u{3042}".repeat(83)); // 249 + 4 bytes
        let dst = tmp.path().join(&long);
        if fs::write(&dst, b"x").is_err() {
            eprintln!("skipped: file system rejects 253-byte names");
            return;
        }
        let p = keep_both_path(&dst, &parent_c, false, &HashSet::new()).unwrap();
        let name = p.file_name().unwrap().to_str().unwrap();
        assert!(name.len() <= MAX_NAME_BYTES, "{} bytes", name.len());
        assert!(name.ends_with(" (1).txt"));
        assert_eq!(name, format!("{} (1).txt", "\u{3042}".repeat(82)));
        fs::write(&p, b"y").unwrap();
    }

    /// R2-L-1: an all-zero volume serial / file index is "unknown".
    #[test]
    fn zero_identity_is_unknown() {
        assert_eq!(identity_from_parts(0, 0), None);
        assert_eq!(identity_from_parts(7, 0), Some((7, 0)));
        assert_eq!(identity_from_parts(0, 9), Some((0, 9)));
    }

    /// R2-H-1: the opened handle and the no-follow path identity agree for a
    /// regular file (the check `open_source_file` relies on).
    #[cfg(any(unix, windows))]
    #[test]
    fn opened_identity_matches_path_identity() {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("a.txt");
        let b = tmp.path().join("b.txt");
        fs::write(&a, b"a").unwrap();
        fs::write(&b, b"b").unwrap();
        let f = open_source_file(&a).unwrap();
        assert!(opened_identity(&f).is_some());
        assert_eq!(opened_identity(&f), file_identity(&a));
        assert_ne!(opened_identity(&f), file_identity(&b));
    }

    /// R2-H-1 (recommended part): a short read is detected before a
    /// cross-device move deletes its source.
    #[test]
    fn copied_length_must_match() {
        let p = Path::new("x");
        check_copied_len(p, 10, 10).unwrap();
        assert!(check_copied_len(p, 0, 10).is_err());
        assert!(check_copied_len(p, 11, 10).is_err());
    }

    #[test]
    fn truncation_helper() {
        assert_eq!(truncate_on_char_boundary("abc", 5), "abc");
        assert_eq!(truncate_on_char_boundary("\u{3042}\u{3044}", 4), "\u{3042}");
        assert_eq!(truncate_on_char_boundary("\u{3042}", 2), "");
    }

    /// M-4: removing a directory symlink removes only the link.
    #[cfg(windows)]
    #[test]
    fn remove_tree_removes_directory_symlinks_only() {
        let tmp = tempfile::tempdir().unwrap();
        let target = tmp.path().join("target");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("keep.txt"), b"k").unwrap();
        let link = tmp.path().join("link");
        if let Err(e) = std::os::windows::fs::symlink_dir(&target, &link) {
            eprintln!("skipped: cannot create symlinks here: {e}");
            return;
        }
        remove_tree(&link).unwrap();
        assert!(fs::symlink_metadata(&link).is_err());
        assert!(target.join("keep.txt").exists());
    }
}
