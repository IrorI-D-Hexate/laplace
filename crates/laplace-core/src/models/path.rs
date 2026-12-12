//! Lossless path transport across the IPC boundary.
//!
//! Linux file names may be arbitrary bytes. Sending `to_string_lossy()` to the
//! front end and back would turn invalid bytes into U+FFFD and the path could
//! no longer be opened. Every path we hand out therefore carries an optional
//! `rawPathB64` with the exact bytes whenever the path is not valid UTF-8.

use crate::core::errors::{Error, Result};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// A path as exchanged with the front end.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathRef {
    /// Display form (lossy if the path is not UTF-8).
    pub path: String,
    /// Base64 of the raw OS bytes, present only when `path` is lossy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_path_b64: Option<String>,
}

impl PathRef {
    pub fn from_path(path: &Path) -> Self {
        let (path, raw_path_b64) = encode_path(path);
        Self { path, raw_path_b64 }
    }

    /// Restores the exact OS path.
    pub fn to_path_buf(&self) -> Result<PathBuf> {
        decode_path(&self.path, self.raw_path_b64.as_deref())
    }
}

/// Returns the display string and, when needed, the raw bytes as base64.
pub fn encode_path(path: &Path) -> (String, Option<String>) {
    match path.to_str() {
        Some(s) => (s.to_owned(), None),
        None => (path.to_string_lossy().into_owned(), raw_b64(path)),
    }
}

#[cfg(unix)]
fn raw_b64(path: &Path) -> Option<String> {
    use std::os::unix::ffi::OsStrExt;
    Some(STANDARD.encode(path.as_os_str().as_bytes()))
}

#[cfg(windows)]
fn raw_b64(path: &Path) -> Option<String> {
    use std::os::windows::ffi::OsStrExt;
    let mut bytes = Vec::new();
    for u in path.as_os_str().encode_wide() {
        bytes.extend_from_slice(&u.to_le_bytes());
    }
    Some(STANDARD.encode(bytes))
}

#[cfg(not(any(unix, windows)))]
fn raw_b64(_path: &Path) -> Option<String> {
    None
}

pub fn decode_path(display: &str, raw_b64: Option<&str>) -> Result<PathBuf> {
    let Some(raw) = raw_b64 else {
        return Ok(PathBuf::from(display));
    };
    let bytes = STANDARD
        .decode(raw)
        .map_err(|e| Error::InvalidPath(format!("bad rawPathB64: {e}")))?;
    bytes_to_path(bytes)
}

#[cfg(unix)]
fn bytes_to_path(bytes: Vec<u8>) -> Result<PathBuf> {
    use std::ffi::OsString;
    use std::os::unix::ffi::OsStringExt;
    Ok(PathBuf::from(OsString::from_vec(bytes)))
}

#[cfg(windows)]
fn bytes_to_path(bytes: Vec<u8>) -> Result<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    if !bytes.len().is_multiple_of(2) {
        return Err(Error::InvalidPath(
            "odd byte length for wide Windows path".into(),
        ));
    }
    let wide: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    Ok(PathBuf::from(OsString::from_wide(&wide)))
}

#[cfg(not(any(unix, windows)))]
fn bytes_to_path(bytes: Vec<u8>) -> Result<PathBuf> {
    String::from_utf8(bytes)
        .map(PathBuf::from)
        .map_err(|_| Error::InvalidPath("non UTF-8 path on this platform".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_paths_have_no_raw_field() {
        let r = PathRef::from_path(Path::new("/home/user/ダウンロード"));
        assert_eq!(r.raw_path_b64, None);
        assert_eq!(
            r.to_path_buf().unwrap(),
            PathBuf::from("/home/user/ダウンロード")
        );
    }

    #[cfg(unix)]
    #[test]
    fn non_utf8_paths_round_trip() {
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;
        let original = PathBuf::from(OsStr::from_bytes(b"/tmp/bad-\xff\xfe-name"));
        let r = PathRef::from_path(&original);
        assert!(r.path.contains('\u{FFFD}'));
        assert!(r.raw_path_b64.is_some());
        // Through JSON, as over IPC.
        let json = serde_json::to_string(&r).unwrap();
        let back: PathRef = serde_json::from_str(&json).unwrap();
        assert_eq!(back.to_path_buf().unwrap(), original);
    }
}
