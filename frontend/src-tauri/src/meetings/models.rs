//! Which transcription models a meeting uses (per language), whether they are on
//! disk, and downloading them through the existing Parakeet and Whisper downloaders.

use std::path::{Path, PathBuf};

use clueless_core::model::{MeetingPrefs, ModelPair, ModelStatus};
use tauri::{AppHandle, Manager, Runtime};

use crate::config::WHISPER_MODEL_CATALOG;
use crate::parakeet_engine::parakeet_engine::catalog_entry;

#[derive(Clone, Copy, PartialEq)]
enum Engine {
    Parakeet,
    Whisper,
}

struct Entry {
    name: &'static str,
    /// "live" or "fine" (the slot the model can fill).
    kind: &'static str,
    engine: Engine,
    license: &'static str,
}

const CATALOG: &[Entry] = &[
    Entry { name: "pianissimo-sv-int8", kind: "live", engine: Engine::Parakeet, license: "CC BY 4.0" },
    Entry { name: "parakeet-tdt-0.6b-v3-int8", kind: "live", engine: Engine::Parakeet, license: "CC BY 4.0" },
    Entry { name: "kb-whisper-large-q5_0", kind: "fine", engine: Engine::Whisper, license: "Apache-2.0" },
    Entry { name: "kb-whisper-medium-q5_0", kind: "fine", engine: Engine::Whisper, license: "Apache-2.0" },
    Entry { name: "large-v3-turbo", kind: "fine", engine: Engine::Whisper, license: "MIT" },
];

fn entry(name: &str) -> Option<&'static Entry> {
    CATALOG.iter().find(|e| e.name == name)
}

/// Swedish meetings use the Swedish pair, every other language the other pair.
pub fn for_language(prefs: &MeetingPrefs, language: &str) -> ModelPair {
    if language == "sv" {
        prefs.swedish.clone()
    } else {
        prefs.other.clone()
    }
}

/// Rejects a model that is unknown or cannot fill its slot.
pub fn validate(prefs: &MeetingPrefs) -> Result<(), String> {
    if prefs.default_language.trim().is_empty() {
        return Err("default language is empty".into());
    }
    for (name, kind) in [
        (&prefs.swedish.live, "live"),
        (&prefs.swedish.fine, "fine"),
        (&prefs.other.live, "live"),
        (&prefs.other.fine, "fine"),
    ] {
        match entry(name) {
            Some(e) if e.kind == kind => {}
            _ => return Err(format!("{name:?} is not a {kind} model")),
        }
    }
    Ok(())
}

fn models_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("models"))
        .map_err(|e| e.to_string())
}

/// Size in MB and presence on disk. Presence is a file check (exact sizes for Parakeet,
/// at least 90% of the catalog size for Whisper), never a hash, so it stays cheap.
fn on_disk(models_dir: &Path, e: &Entry) -> Option<(u32, bool)> {
    match e.engine {
        Engine::Parakeet => catalog_entry(&models_dir.join("parakeet"), e.name),
        Engine::Whisper => {
            let &(_, filename, size_mb, ..) =
                WHISPER_MODEL_CATALOG.iter().find(|m| m.0 == e.name)?;
            let min_bytes = (size_mb as u64) * 1024 * 1024 / 10 * 9;
            let present = std::fs::metadata(models_dir.join(filename))
                .map(|m| m.len() >= min_bytes)
                .unwrap_or(false);
            Some((size_mb, present))
        }
    }
}

/// The models of `pair` that are not downloaded yet (live first).
pub fn missing_in(models_dir: &Path, pair: &ModelPair) -> Vec<String> {
    [&pair.live, &pair.fine]
        .into_iter()
        .filter(|name| {
            !entry(name)
                .and_then(|e| on_disk(models_dir, e))
                .is_some_and(|(_, downloaded)| downloaded)
        })
        .cloned()
        .collect()
}

pub fn missing<R: Runtime>(app: &AppHandle<R>, pair: &ModelPair) -> Vec<String> {
    match models_dir(app) {
        Ok(dir) => missing_in(&dir, pair),
        Err(_) => vec![pair.live.clone(), pair.fine.clone()],
    }
}

fn status_in(models_dir: &Path) -> Vec<ModelStatus> {
    CATALOG
        .iter()
        .map(|e| {
            let (size_mb, downloaded) = on_disk(models_dir, e).unwrap_or((0, false));
            ModelStatus {
                name: e.name.into(),
                kind: e.kind.into(),
                size_mb: size_mb.into(),
                downloaded,
                license: e.license.into(),
            }
        })
        .collect()
}

#[tauri::command]
pub fn meeting_models_status<R: Runtime>(app: AppHandle<R>) -> Result<Vec<ModelStatus>, String> {
    Ok(status_in(&models_dir(&app)?))
}

/// Downloads one catalogued model. Progress goes out on the engines' own events
/// (`parakeet-model-download-progress`, `model-download-progress`).
#[tauri::command]
pub async fn meeting_model_download(app: tauri::AppHandle, name: String) -> Result<(), String> {
    let e = entry(&name).ok_or_else(|| format!("unknown model {name:?}"))?;
    match e.engine {
        Engine::Parakeet => {
            crate::parakeet_engine::parakeet_init().await?;
            crate::parakeet_engine::parakeet_download_model(app, name).await
        }
        Engine::Whisper => {
            crate::whisper_engine::commands::whisper_init().await?;
            crate::whisper_engine::commands::whisper_download_model(app, name).await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(live: &str, fine: &str) -> ModelPair {
        ModelPair { live: live.into(), fine: fine.into() }
    }

    #[test]
    fn swedish_maps_to_pianissimo_and_kb_whisper() {
        let prefs = MeetingPrefs::default();
        assert_eq!(
            for_language(&prefs, "sv"),
            pair("pianissimo-sv-int8", "kb-whisper-large-q5_0")
        );
    }

    #[test]
    fn other_languages_map_to_parakeet_and_turbo() {
        let prefs = MeetingPrefs::default();
        for language in ["en", "de", "no", ""] {
            assert_eq!(
                for_language(&prefs, language),
                pair("parakeet-tdt-0.6b-v3-int8", "large-v3-turbo"),
                "{language:?}"
            );
        }
    }

    #[test]
    fn missing_reports_undownloaded_models() {
        let dir = tempfile::tempdir().unwrap();
        let sv = MeetingPrefs::default().swedish;
        assert_eq!(
            missing_in(dir.path(), &sv),
            vec!["pianissimo-sv-int8", "kb-whisper-large-q5_0"]
        );

        // A Whisper file of the catalog size counts as downloaded (sparse, no real data).
        let file = std::fs::File::create(dir.path().join("ggml-kb-whisper-large-q5_0.bin")).unwrap();
        file.set_len(1031 * 1024 * 1024).unwrap();
        assert_eq!(missing_in(dir.path(), &sv), vec!["pianissimo-sv-int8"]);

        assert_eq!(
            missing_in(dir.path(), &pair("nope", "large-v3-turbo")),
            vec!["nope", "large-v3-turbo"]
        );
    }

    #[test]
    fn every_catalog_model_is_downloadable_and_the_defaults_fit_their_slots() {
        let dir = tempfile::tempdir().unwrap();
        for status in status_in(dir.path()) {
            assert!(status.size_mb > 0, "{} has no known size", status.name);
            assert!(!status.downloaded);
        }
        validate(&MeetingPrefs::default()).unwrap();
        let mut swapped = MeetingPrefs::default();
        swapped.swedish.live = "kb-whisper-large-q5_0".into();
        assert!(validate(&swapped).is_err());
    }
}
