//! Tauri v2 host for the Laplace file explorer.

pub mod commands;
pub mod platform;
mod protocol;
pub mod state;
pub mod transfers;

use laplace_core::core::telemetry::logging::init_logging;
use state::AppState;
use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

pub fn run() {
    init_logging();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(window_state_flags())
                .build(),
        )
        .register_asynchronous_uri_scheme_protocol(protocol::SCHEME, protocol::handle)
        .setup(|app| {
            app.manage(AppState::new(app.handle().clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::app_get_launch_dir,
            commands::fs::fs_list_dir,
            commands::fs::fs_read_preview,
            commands::fs::fs_get_sidebar_places,
            commands::fs::fs_watch_dir,
            commands::fs::fs_unwatch_dir,
            commands::fs::fs_trash_items,
            commands::fs::fs_list_trash,
            commands::fs::fs_restore_trash,
            commands::fs::fs_purge_trash,
            commands::fs::fs_open_default,
            commands::fs::fs_create_dir,
            commands::fs::fs_create_file,
            commands::fs::fs_rename,
            commands::fs::fs_plan_transfer,
            commands::fs::fs_transfer_items,
            commands::fs::fs_cancel_transfer,
            commands::fs::fs_undo_last,
            commands::fs::fs_undo_entry,
            commands::fs::fs_list_journal,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Laplace");
}

/// Decorations come from the per-platform config, never from saved state.
/// Wayland does not let clients position windows, so position is not
/// restored there either.
fn window_state_flags() -> StateFlags {
    let mut flags = StateFlags::all() & !StateFlags::DECORATIONS;
    if cfg!(target_os = "linux") && std::env::var_os("WAYLAND_DISPLAY").is_some() {
        flags &= !StateFlags::POSITION;
    }
    flags
}
