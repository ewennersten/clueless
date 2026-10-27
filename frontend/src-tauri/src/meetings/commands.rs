//! Recording commands. Errors are `CommandError`s with the codes documented on
//! [`super::recorder::Recorder`]; the typed client is `frontend/src/lib/api/clueless.ts`.

use clueless_core::model::{Meeting, RecordingStatus};
use clueless_core::CommandError;
use tauri::AppHandle;

use super::recorder;

/// `language` `None` means the default language from the meeting preferences.
#[tauri::command]
pub async fn recording_start(app: AppHandle, language: Option<String>) -> Result<Meeting, CommandError> {
    recorder::start(&app, language).await
}

#[tauri::command]
pub async fn recording_stop(app: AppHandle) -> Result<(), CommandError> {
    recorder::stop(&app).await
}

#[tauri::command]
pub async fn recording_pause(app: AppHandle) -> Result<(), CommandError> {
    recorder::set_paused(&app, true).await
}

#[tauri::command]
pub async fn recording_resume(app: AppHandle) -> Result<(), CommandError> {
    recorder::set_paused(&app, false).await
}

#[tauri::command]
pub fn recording_status(app: AppHandle) -> RecordingStatus {
    recorder::status(&app)
}

/// Every command in this module, for the drift test in `clueless_commands.rs`.
#[cfg(test)]
pub const COMMAND_NAMES: &[&str] = &[
    "recording_start",
    "recording_stop",
    "recording_pause",
    "recording_resume",
    "recording_status",
];
