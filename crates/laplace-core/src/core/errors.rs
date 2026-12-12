use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};
use std::io;
use std::path::{Path, PathBuf};
use thiserror::Error;

pub type Result<T> = std::result::Result<T, Error>;

/// Errors produced by the Laplace core.
///
/// Serialized for IPC as `{ "code": "...", "message": "...", "path": "..." | null }`
/// so the front end can show permission problems, broken links and the like
/// instead of silently swallowing them.
#[derive(Debug, Error)]
pub enum Error {
    #[error("not found: {}", .0.display())]
    NotFound(PathBuf),
    #[error("permission denied: {}", .0.display())]
    PermissionDenied(PathBuf),
    #[error("not a directory: {}", .0.display())]
    NotADirectory(PathBuf),
    #[error("invalid path: {0}")]
    InvalidPath(String),
    #[error("unsupported on this platform: {0}")]
    Unsupported(&'static str),
    #[error("file watch limit reached: {0}")]
    WatchLimit(String),
    #[error("watch error: {0}")]
    Watch(String),
    #[error("trash error: {0}")]
    Trash(String),
    #[error("not implemented: {0}")]
    NotImplemented(&'static str),
    #[error("io error: {0}")]
    Io(#[from] io::Error),
    #[error("{0}")]
    Other(String),
}

impl Error {
    /// Maps an I/O error that happened while touching `path` to the most specific variant.
    pub fn io_at(path: &Path, err: io::Error) -> Self {
        match err.kind() {
            io::ErrorKind::NotFound => Error::NotFound(path.to_path_buf()),
            io::ErrorKind::PermissionDenied => Error::PermissionDenied(path.to_path_buf()),
            io::ErrorKind::NotADirectory => Error::NotADirectory(path.to_path_buf()),
            _ => Error::Io(err),
        }
    }

    /// Stable machine-readable code used by the front end.
    pub fn code(&self) -> &'static str {
        match self {
            Error::NotFound(_) => "not_found",
            Error::PermissionDenied(_) => "permission_denied",
            Error::NotADirectory(_) => "not_a_directory",
            Error::InvalidPath(_) => "invalid_path",
            Error::Unsupported(_) => "unsupported",
            Error::WatchLimit(_) => "watch_limit",
            Error::Watch(_) => "watch_error",
            Error::Trash(_) => "trash_error",
            Error::NotImplemented(_) => "not_implemented",
            Error::Io(_) => "io_error",
            Error::Other(_) => "other",
        }
    }

    fn path(&self) -> Option<&Path> {
        match self {
            Error::NotFound(p) | Error::PermissionDenied(p) | Error::NotADirectory(p) => Some(p),
            _ => None,
        }
    }
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        let mut s = serializer.serialize_struct("Error", 3)?;
        s.serialize_field("code", self.code())?;
        s.serialize_field("message", &self.to_string())?;
        s.serialize_field("path", &self.path().map(|p| p.to_string_lossy()))?;
        s.end()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn io_errors_map_to_specific_variants() {
        let p = Path::new("/x");
        let e = Error::io_at(p, io::Error::from(io::ErrorKind::PermissionDenied));
        assert_eq!(e.code(), "permission_denied");
        let e = Error::io_at(p, io::Error::from(io::ErrorKind::NotFound));
        assert_eq!(e.code(), "not_found");
    }

    #[test]
    fn serializes_as_structured_dto() {
        let e = Error::NotFound(PathBuf::from("/missing"));
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["code"], "not_found");
        assert_eq!(v["path"], "/missing");
        assert!(v["message"].as_str().unwrap().contains("/missing"));
    }
}
