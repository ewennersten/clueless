//! Meeting preferences, stored as one JSON value in `ui.json` next to the UI language
//! and the quick add shortcut.

use clueless_core::model::MeetingPrefs;
use tauri::{AppHandle, Runtime};
use tauri_plugin_store::StoreExt;

const STORE: &str = "ui.json";
const STORE_KEY: &str = "meetingPrefs";

/// Saved preferences; a missing or unreadable value (and any missing field) gives the defaults.
pub fn load<R: Runtime>(app: &AppHandle<R>) -> MeetingPrefs {
    app.store(STORE)
        .ok()
        .and_then(|store| store.get(STORE_KEY))
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

pub fn save<R: Runtime>(app: &AppHandle<R>, prefs: &MeetingPrefs) -> Result<(), String> {
    let store = app.store(STORE).map_err(|e| e.to_string())?;
    store.set(
        STORE_KEY,
        serde_json::to_value(prefs).map_err(|e| e.to_string())?,
    );
    store.save().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn meeting_prefs_get<R: Runtime>(app: AppHandle<R>) -> MeetingPrefs {
    load(&app)
}

/// Saves, and re-registers a changed recording shortcut first (a shortcut that can't
/// be registered rejects the whole change).
#[tauri::command]
pub fn meeting_prefs_set<R: Runtime>(app: AppHandle<R>, prefs: MeetingPrefs) -> Result<(), String> {
    super::models::validate(&prefs)?;
    super::replace_shortcut(&app, &load(&app).shortcut, &prefs.shortcut)?;
    save(&app, &prefs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_key_gives_defaults() {
        let prefs: MeetingPrefs = serde_json::from_str("{}").unwrap();
        assert_eq!(prefs, MeetingPrefs::default());
        assert_eq!(prefs.default_language, "sv");
        assert_eq!(prefs.shortcut, "Alt+Super+KeyR");
        assert_eq!(prefs.swedish.live, "pianissimo-sv-int8");
        assert_eq!(prefs.swedish.fine, "kb-whisper-large-q5_0");
        assert_eq!(prefs.other.live, "parakeet-tdt-0.6b-v3-int8");
        assert_eq!(prefs.other.fine, "large-v3-turbo");
    }

    #[test]
    fn a_partial_value_keeps_the_other_defaults() {
        let prefs: MeetingPrefs = serde_json::from_str(r#"{"neverKeepAudio":true}"#).unwrap();
        assert!(prefs.never_keep_audio);
        assert_eq!(prefs.swedish, MeetingPrefs::default().swedish);
    }
}
