//! Recording, re-analysis and the suggestion commands that change the inbox count
//! (shown in the tray). Errors are `CommandError`s with the codes documented on
//! [`super::recorder::Recorder`] and the `Store`; the typed client is
//! `frontend/src/lib/api/clueless.ts`.

use clueless_core::model::{Meeting, RecordingStatus, Suggestion, TaskDetail};
use clueless_core::CommandError;
use tauri::AppHandle;

use super::recorder;

/// "Run analysis again". Errors: `not_found`, `busy` (the meeting is recording).
#[tauri::command]
pub async fn meeting_reanalyze(app: AppHandle, id: String) -> Result<(), CommandError> {
    recorder::reanalyze(&app, id).await
}

fn logged<T>(name: &str, result: clueless_core::Result<T>) -> Result<T, CommandError> {
    result.map_err(|e| {
        log::warn!("{name} failed: {e}");
        CommandError::from(e)
    })
}

/// The result of a suggestion command, after the tray's inbox count is refreshed.
async fn with_inbox<T>(app: &AppHandle, name: &str, result: clueless_core::Result<T>) -> Result<T, CommandError> {
    crate::tray::refresh_inbox(app).await;
    logged(name, result)
}

/// Deleting a meeting takes its pending suggestions with it: `meeting-changed` is
/// emitted, which also refreshes the tray's inbox count.
#[tauri::command]
pub async fn meeting_delete(app: AppHandle, id: String) -> Result<(), CommandError> {
    let result = recorder::store(&app)?.meeting_delete(id.clone()).await;
    if result.is_ok() {
        recorder::notifier(&app)(recorder::Notice::MeetingChanged(id));
    }
    logged("meeting_delete", result)
}

#[tauri::command]
pub async fn suggestion_accept(app: AppHandle, id: String) -> Result<TaskDetail, CommandError> {
    let result = recorder::store(&app)?.suggestion_accept(id).await;
    with_inbox(&app, "suggestion_accept", result).await
}

#[tauri::command]
pub async fn suggestion_dismiss(app: AppHandle, id: String) -> Result<(), CommandError> {
    let result = recorder::store(&app)?.suggestion_dismiss(id).await;
    with_inbox(&app, "suggestion_dismiss", result).await
}

/// Undo a dismissal. Errors: `not_found`, `suggestion_not_dismissed`.
#[tauri::command]
pub async fn suggestion_restore(app: AppHandle, id: String) -> Result<Suggestion, CommandError> {
    let result = recorder::store(&app)?.suggestion_restore(id).await;
    with_inbox(&app, "suggestion_restore", result).await
}

#[tauri::command]
pub async fn suggestions_accept_all(app: AppHandle, meeting_id: String) -> Result<Vec<TaskDetail>, CommandError> {
    let result = recorder::store(&app)?.suggestions_accept_all(meeting_id).await;
    with_inbox(&app, "suggestions_accept_all", result).await
}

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

/// Record from another microphone ("Name (input)"; `None` = the system default)
/// and keep it as the preference. Errors: `not_recording`, `mic_unavailable`,
/// `mic_switch_busy`.
#[tauri::command]
pub async fn recording_switch_mic(app: AppHandle, device: Option<String>) -> Result<RecordingStatus, CommandError> {
    recorder::switch_mic(&app, device).await
}

/// False when no summary model is configured or the built-in one is not downloaded:
/// the recording view warns that the analysis can't run (a desktop command, see
/// `lib/desktop.ts`).
#[tauri::command]
pub async fn summary_model_ready(app: AppHandle) -> bool {
    match super::analysis::ConfiguredLlm::from_settings(&app).await {
        Ok(llm) => llm.is_ready(),
        Err(e) => {
            log::info!("summary model not ready: {e}");
            false
        }
    }
}

/// Every command in this module, for the drift test in `clueless_commands.rs`.
#[cfg(test)]
pub const COMMAND_NAMES: &[&str] = &[
    "recording_start",
    "recording_stop",
    "recording_pause",
    "recording_resume",
    "recording_status",
    "recording_switch_mic",
    "meeting_reanalyze",
    "meeting_delete",
    "suggestion_accept",
    "suggestion_dismiss",
    "suggestion_restore",
    "suggestions_accept_all",
];
