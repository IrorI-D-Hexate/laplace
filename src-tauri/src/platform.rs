//! Platform-specific start-up tweaks.

/// Applies WebKitGTK rendering workarounds on Linux.
///
/// WebKitGTK's DMA-BUF renderer shows a white or black window (or crashes) on
/// Wayland with the proprietary NVIDIA driver. The renderer is disabled when:
/// - `--disable-gpu` is passed or `LAPLACE_DISABLE_GPU=1` is set (also turns
///   off accelerated compositing), or
/// - a Wayland session with the NVIDIA driver is detected, unless
///   `LAPLACE_DISABLE_GPU=0` opts out.
///
/// Variables the user already set are never overridden.
///
/// Call this from `main` before spawning threads: it mutates the process
/// environment.
pub fn configure_webview_env() {
    #[cfg(target_os = "linux")]
    linux::configure();
}

#[cfg(target_os = "linux")]
mod linux {
    use std::env;
    use std::path::Path;

    const DMABUF: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
    const COMPOSITING: &str = "WEBKIT_DISABLE_COMPOSITING_MODE";

    pub fn configure() {
        let flag = env::args().any(|a| a == "--disable-gpu");
        let setting = env::var("LAPLACE_DISABLE_GPU").ok();
        let forced = flag || matches!(setting.as_deref(), Some("1" | "true"));
        let opted_out = matches!(setting.as_deref(), Some("0" | "false"));

        if forced {
            set_default(DMABUF, "1");
            set_default(COMPOSITING, "1");
        } else if !opted_out && is_wayland() && has_nvidia_driver() {
            set_default(DMABUF, "1");
        }
    }

    fn set_default(key: &str, value: &str) {
        if env::var_os(key).is_none() {
            // Single-threaded at this point (called first thing in main).
            env::set_var(key, value);
        }
    }

    fn is_wayland() -> bool {
        env::var_os("WAYLAND_DISPLAY").is_some()
            || env::var("XDG_SESSION_TYPE").is_ok_and(|v| v == "wayland")
    }

    fn has_nvidia_driver() -> bool {
        Path::new("/proc/driver/nvidia/version").exists()
    }
}
