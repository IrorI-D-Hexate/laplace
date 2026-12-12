// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Must run before any thread is spawned and before WebKitGTK starts.
    laplace_lib::platform::configure_webview_env();
    laplace_lib::run();
}
