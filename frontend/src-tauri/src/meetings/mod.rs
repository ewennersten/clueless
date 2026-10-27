pub mod commands;
pub mod models;
pub mod prefs;
pub mod queue;
pub mod recorder;
pub mod temp_audio;

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// Manage the recorder, register the recording shortcut and clean up old audio.
pub fn setup(app: &AppHandle) {
    match app.path().app_cache_dir() {
        Ok(cache) => {
            // Task 8: spawn the processing worker with `jobs`.
            let (queue, _jobs) = queue::ProcessingQueue::new();
            app.manage(recorder::MeetingsState::new(app, temp_audio::root(&cache), queue));
        }
        Err(e) => log::error!("no app cache dir, recording is unavailable: {e}"),
    }

    match temp_audio::remove_legacy_recordings_folder() {
        Ok(true) => log::info!("removed the legacy recordings folder"),
        Ok(false) => {}
        Err(e) => log::warn!("could not remove the legacy recordings folder: {e}"),
    }

    // Task 8: startup sweep (leftover recording-tmp dirs and unfinished meetings).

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
