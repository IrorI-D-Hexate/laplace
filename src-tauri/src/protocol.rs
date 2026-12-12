//! `preview://` URI scheme serving image files to the preview pane.
//!
//! The front end has no file-system access. Instead of opening the asset
//! protocol to every path, this scheme serves only regular image files, with
//! a size cap. URL form (built by `previewUrl()` in the UI):
//!
//! `preview://localhost/<base64url(raw path bytes)>`
//! (`http://preview.localhost/...` on Windows)

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use laplace_core::services::fs::preview::image_mime;
use std::fs;
use std::io::Read;
use std::path::PathBuf;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{Runtime, UriSchemeContext, UriSchemeResponder};

pub const SCHEME: &str = "preview";
const MAX_IMAGE_BYTES: u64 = 64 * 1024 * 1024;

pub fn handle<R: Runtime>(
    _ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let encoded = request.uri().path().trim_start_matches('/').to_owned();
    // File I/O off the main (WebKit) thread.
    tauri::async_runtime::spawn_blocking(move || responder.respond(serve(&encoded)));
}

fn serve(encoded: &str) -> Response<Vec<u8>> {
    match load(encoded) {
        Ok((mime, body)) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime)
            // SVGs are loaded via <img>, but make sure they can never run script.
            .header(
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            )
            .header("X-Content-Type-Options", "nosniff")
            .body(body),
        Err((status, msg)) => Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, "text/plain")
            .body(msg.into_bytes()),
    }
    .unwrap_or_else(|_| Response::new(Vec::new()))
}

type LoadError = (StatusCode, String);

fn load(encoded: &str) -> Result<(&'static str, Vec<u8>), LoadError> {
    let bad = |m: &str| (StatusCode::BAD_REQUEST, m.to_owned());
    let bytes = URL_SAFE_NO_PAD
        .decode(encoded)
        .map_err(|_| bad("invalid path encoding"))?;
    let path = bytes_to_path(bytes).ok_or_else(|| bad("invalid path"))?;

    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let mime = image_mime(&ext).ok_or((StatusCode::FORBIDDEN, "not an image".to_owned()))?;

    let not_found = |e: std::io::Error| (StatusCode::NOT_FOUND, e.to_string());
    let md = fs::metadata(&path).map_err(not_found)?;
    if !md.is_file() {
        return Err((StatusCode::FORBIDDEN, "not a regular file".into()));
    }
    if md.len() > MAX_IMAGE_BYTES {
        return Err((StatusCode::PAYLOAD_TOO_LARGE, "image too large".into()));
    }
    let mut body = Vec::with_capacity(md.len() as usize);
    fs::File::open(&path)
        .map_err(not_found)?
        .take(MAX_IMAGE_BYTES)
        .read_to_end(&mut body)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok((mime, body))
}

#[cfg(unix)]
fn bytes_to_path(bytes: Vec<u8>) -> Option<PathBuf> {
    use std::ffi::OsString;
    use std::os::unix::ffi::OsStringExt;
    Some(PathBuf::from(OsString::from_vec(bytes)))
}

#[cfg(windows)]
fn bytes_to_path(bytes: Vec<u8>) -> Option<PathBuf> {
    let bytes = match String::from_utf8(bytes) {
        Ok(s) => return Some(PathBuf::from(s)),
        Err(e) => e.into_bytes(),
    };
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    if !bytes.len().is_multiple_of(2) {
        return None;
    }
    let wide: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    Some(PathBuf::from(OsString::from_wide(&wide)))
}

#[cfg(not(any(unix, windows)))]
fn bytes_to_path(bytes: Vec<u8>) -> Option<PathBuf> {
    String::from_utf8(bytes).ok().map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url_for(p: &std::path::Path) -> String {
        URL_SAFE_NO_PAD.encode(p.to_string_lossy().as_bytes())
    }

    #[test]
    fn serves_images_only() {
        let dir = std::env::temp_dir().join(format!("laplace-proto-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let png = dir.join("a.png");
        let txt = dir.join("secret.txt");
        fs::write(&png, b"\x89PNG").unwrap();
        fs::write(&txt, b"secret").unwrap();

        let (mime, body) = load(&url_for(&png)).unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(body, b"\x89PNG");
        assert_eq!(load(&url_for(&txt)).unwrap_err().0, StatusCode::FORBIDDEN);
        assert_eq!(
            load(&url_for(&dir.join("missing.png"))).unwrap_err().0,
            StatusCode::NOT_FOUND
        );
        assert_eq!(load("!!!").unwrap_err().0, StatusCode::BAD_REQUEST);
        fs::remove_dir_all(&dir).unwrap();
    }
}
