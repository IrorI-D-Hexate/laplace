//! Sidebar places: home, XDG user directories and mounted volumes.
//!
//! XDG directories are resolved through `dirs`, which reads
//! `~/.config/user-dirs.dirs`, so localized folders such as `~/ダウンロード`
//! are found instead of a hard-coded `~/Downloads`.

use crate::models::path::PathRef;
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaceKind {
    Home,
    Desktop,
    Documents,
    Downloads,
    Pictures,
    Music,
    Videos,
    Root,
    Volume,
    Network,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub kind: PlaceKind,
    /// Label to show: the real (possibly localized) folder name.
    pub label: String,
    #[serde(flatten)]
    pub location: PathRef,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SidebarPlaces {
    pub user: Vec<Place>,
    pub volumes: Vec<Place>,
}

pub fn sidebar_places() -> SidebarPlaces {
    SidebarPlaces {
        user: user_places(),
        volumes: volume_places(),
    }
}

fn user_places() -> Vec<Place> {
    let home = dirs::home_dir();
    let mut out = Vec::new();
    if let Some(h) = &home {
        out.push(place(PlaceKind::Home, h, Some("Home")));
    }
    let candidates = [
        (PlaceKind::Desktop, dirs::desktop_dir()),
        (PlaceKind::Documents, dirs::document_dir()),
        (PlaceKind::Downloads, dirs::download_dir()),
        (PlaceKind::Pictures, dirs::picture_dir()),
        (PlaceKind::Music, dirs::audio_dir()),
        (PlaceKind::Videos, dirs::video_dir()),
    ];
    for (kind, dir) in candidates {
        let Some(dir) = dir else { continue };
        // user-dirs.dirs maps disabled entries to $HOME itself.
        if Some(&dir) == home.as_ref() || !dir.is_dir() {
            continue;
        }
        out.push(place(kind, &dir, None));
    }
    out
}

fn place(kind: PlaceKind, path: &Path, label: Option<&str>) -> Place {
    let label = label.map(str::to_owned).unwrap_or_else(|| {
        path.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string_lossy().into_owned())
    });
    Place {
        kind,
        label,
        location: PathRef::from_path(path),
    }
}

#[cfg(target_os = "linux")]
fn volume_places() -> Vec<Place> {
    let mut out = vec![place(PlaceKind::Root, Path::new("/"), Some("File System"))];
    if let Ok(mounts) = std::fs::read_to_string("/proc/self/mounts") {
        for m in parse_mounts(&mounts) {
            if let Some(kind) = classify_mount(&m) {
                out.push(place(kind, &m.mount_point, None));
            }
        }
    }
    out
}

#[cfg(target_os = "macos")]
fn volume_places() -> Vec<Place> {
    let mut out = vec![place(PlaceKind::Root, Path::new("/"), Some("Macintosh HD"))];
    if let Ok(read) = std::fs::read_dir("/Volumes") {
        for e in read.flatten() {
            let p = e.path();
            // The boot volume shows up as a symlink to "/".
            if p.is_dir() && std::fs::read_link(&p).is_err() {
                out.push(place(PlaceKind::Volume, &p, None));
            }
        }
    }
    out
}

#[cfg(target_os = "windows")]
fn volume_places() -> Vec<Place> {
    const DRIVE_UNKNOWN: u32 = 0;
    const DRIVE_NO_ROOT_DIR: u32 = 1;
    const DRIVE_REMOTE: u32 = 4;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetLogicalDrives() -> u32;
        fn GetDriveTypeW(lp_root_path_name: *const u16) -> u32;
    }

    let system_drive = std::env::var("SystemDrive")
        .ok()
        .and_then(|s| s.chars().next())
        .map(|c| c.to_ascii_uppercase());

    let mask = unsafe { GetLogicalDrives() };
    let mut out = Vec::new();
    for (bit, raw_letter) in (b'A'..=b'Z').enumerate() {
        if (mask & (1u32 << bit)) == 0 {
            continue;
        }
        let letter = char::from(raw_letter);
        let root_str = format!("{letter}:\\");
        let wide: [u16; 4] = [u16::from(raw_letter), u16::from(b':'), u16::from(b'\\'), 0];
        let dtype = unsafe { GetDriveTypeW(wide.as_ptr()) };
        if matches!(dtype, DRIVE_UNKNOWN | DRIVE_NO_ROOT_DIR) {
            continue;
        }
        let kind = if dtype == DRIVE_REMOTE {
            PlaceKind::Network
        } else if system_drive == Some(letter) {
            PlaceKind::Root
        } else {
            PlaceKind::Volume
        };
        let label = if dtype == DRIVE_REMOTE {
            format!("Network Drive ({letter}:)")
        } else {
            format!("Local Disk ({letter}:)")
        };
        out.push(place(kind, Path::new(&root_str), Some(&label)));
    }
    out
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
fn volume_places() -> Vec<Place> {
    Vec::new()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MountEntry {
    pub source: String,
    pub mount_point: PathBuf,
    pub fs_type: String,
}

/// File systems that never represent user storage.
const PSEUDO_FS_TYPES: &[&str] = &[
    "proc",
    "sysfs",
    "tmpfs",
    "devtmpfs",
    "devpts",
    "cgroup",
    "cgroup2",
    "squashfs",
    "overlay",
    "autofs",
    "mqueue",
    "debugfs",
    "tracefs",
    "securityfs",
    "pstore",
    "bpf",
    "configfs",
    "fusectl",
    "hugetlbfs",
    "efivarfs",
    "binfmt_misc",
    "ramfs",
    "nsfs",
    "rpc_pipefs",
    "selinuxfs",
];

/// Parses `/proc/mounts`, decoding the octal escapes used for spaces etc.
pub fn parse_mounts(text: &str) -> Vec<MountEntry> {
    text.lines()
        .filter_map(|line| {
            let mut f = line.split_whitespace();
            let source = unescape_mount(f.next()?);
            let mount_point = PathBuf::from(unescape_mount(f.next()?));
            let fs_type = f.next()?.to_owned();
            Some(MountEntry {
                source,
                mount_point,
                fs_type,
            })
        })
        .collect()
}

/// Returns the sidebar kind for mounts users care about, `None` otherwise.
pub fn classify_mount(m: &MountEntry) -> Option<PlaceKind> {
    if PSEUDO_FS_TYPES.contains(&m.fs_type.as_str()) {
        return None;
    }
    let p = m.mount_point.to_string_lossy();
    if m.fs_type == "fuse.gvfsd-fuse" {
        return Some(PlaceKind::Network);
    }
    let removable = ["/run/media/", "/media/", "/mnt/"];
    if removable.iter().any(|r| p.starts_with(r)) {
        return Some(match m.fs_type.as_str() {
            "nfs" | "nfs4" | "cifs" | "smb3" | "fuse.sshfs" => PlaceKind::Network,
            _ => PlaceKind::Volume,
        });
    }
    None
}

fn unescape_mount(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 3 < bytes.len() {
            let oct = &bytes[i + 1..i + 4];
            if oct.iter().all(|b| (b'0'..=b'7').contains(b)) {
                let v = (oct[0] - b'0') as u32 * 64
                    + (oct[1] - b'0') as u32 * 8
                    + (oct[2] - b'0') as u32;
                if let Ok(v) = u8::try_from(v) {
                    out.push(v);
                    i += 4;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "\
proc /proc proc rw,nosuid 0 0
/dev/nvme0n1p2 / btrfs rw,relatime 0 0
tmpfs /tmp tmpfs rw 0 0
/dev/sda1 /run/media/user/My\\040Drive exfat rw 0 0
/dev/sdb1 /mnt/backup ext4 rw 0 0
//nas/share /mnt/nas cifs rw 0 0
gvfsd-fuse /run/user/1000/gvfs fuse.gvfsd-fuse rw 0 0
/dev/loop0 /var/lib/snapd/snap/core squashfs ro 0 0
";

    #[test]
    fn parses_and_unescapes() {
        let m = parse_mounts(SAMPLE);
        assert_eq!(m.len(), 8);
        assert_eq!(m[3].mount_point, PathBuf::from("/run/media/user/My Drive"));
    }

    #[test]
    fn classifies_user_relevant_mounts_only() {
        let kinds: Vec<_> = parse_mounts(SAMPLE)
            .iter()
            .map(|m| (m.mount_point.clone(), classify_mount(m)))
            .filter_map(|(p, k)| k.map(|k| (p, k)))
            .collect();
        assert_eq!(
            kinds,
            vec![
                (PathBuf::from("/run/media/user/My Drive"), PlaceKind::Volume),
                (PathBuf::from("/mnt/backup"), PlaceKind::Volume),
                (PathBuf::from("/mnt/nas"), PlaceKind::Network),
                (PathBuf::from("/run/user/1000/gvfs"), PlaceKind::Network),
            ]
        );
    }

    #[test]
    fn home_is_listed_first() {
        let places = user_places();
        if dirs::home_dir().is_some() {
            assert_eq!(places[0].kind, PlaceKind::Home);
        }
    }
}
