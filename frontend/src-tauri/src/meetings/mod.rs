pub mod analysis;
pub mod commands;
pub mod diarize;
pub mod fine_pass;
pub mod models;
pub mod prefs;
pub mod queue;
pub mod recorder;
pub mod temp_audio;

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// Clean up after a crash, start the processing queue, manage the recorder and
/// register the recording shortcut. Needs the database (`AppState`).
pub fn setup(app: &AppHandle) {
    match temp_audio::remove_legacy_recordings_folder() {
        Ok(true) => log::info!("removed the legacy recordings folder"),
        Ok(false) => {}
        Err(e) => log::warn!("could not remove the legacy recordings folder: {e}"),
    }

    match app.path().app_cache_dir() {
        Ok(cache) => {
            let root = temp_audio::root(&cache);
            let queue = queue::ProcessingQueue::spawn(app.clone());
            match recorder::store(app) {
                // Before the recorder exists, so no new recording's audio is swept.
                Ok(store) => tauri::async_runtime::block_on(queue::sweep(&store, &root, &queue)),
                Err(e) => log::error!("startup sweep skipped: {}", e.message),
            }
            app.manage(recorder::MeetingsState::new(app, root, queue));
        }
        Err(e) => log::error!("no app cache dir, recording is unavailable: {e}"),
    }

    let tray_app = app.clone();
    tauri::async_runtime::spawn(async move { crate::tray::refresh_inbox(&tray_app).await });

    if let Err(e) = register_shortcut(app, &prefs::load(app).shortcut) {
        log::warn!("recording shortcut: {e}");
    }
}

/// Pressed: start when idle, stop when recording.
fn register_shortcut<R: Runtime>(app: &AppHandle<R>, shortcut: &str) -> Result<(), String> {
    let parsed: Shortcut = shortcut
        .parse()
        .map_err(|e| format!("invalid shortcut {shortcut:?}: {e}"))?;
    app.global_shortcut()
        .on_shortcut(parsed, |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let app = app.clone();
                tauri::async_runtime::spawn(async move { recorder::toggle(&app).await });
            }
        })
        .map_err(|e| format!("could not register {shortcut:?}: {e}"))
}

/// Swap the recording shortcut. The old one is released only after the new one is
/// registered, so a bad choice leaves the old shortcut working.
pub(crate) fn replace_shortcut<R: Runtime>(app: &AppHandle<R>, old: &str, new: &str) -> Result<(), String> {
    if old == new {
        return Ok(());
    }
    register_shortcut(app, new)?;
    if let Ok(parsed) = old.parse::<Shortcut>() {
        let _ = app.global_shortcut().unregister(parsed);
    }
    Ok(())
}
