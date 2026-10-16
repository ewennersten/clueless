use log::{error, info};
use tauri::{AppHandle, Emitter, Manager};

use super::manager::DatabaseManager;
use crate::state::AppState;

/// Open (or create) the database on app startup.
///
/// The task manager works without any onboarding, so the database is always ready
/// before the window loads. On first launch the default local models are recorded
/// and the frontend is told, so it can offer meeting setup when the user wants it.
pub async fn initialize_database_on_startup(app: &AppHandle) -> Result<(), String> {
    let is_first_launch = DatabaseManager::is_first_launch(app)
        .await
        .map_err(|e| format!("Failed to check first launch status: {}", e))?;

    let db_manager = DatabaseManager::new_from_app_handle(app)
        .await
        .map_err(|e| format!("Failed to initialize database manager: {}", e))?;

    if is_first_launch {
        seed_default_settings(db_manager.pool()).await;
    }
    app.manage(AppState { db_manager });
    info!("Database initialized (first launch: {})", is_first_launch);

    if is_first_launch {
        // Delay event emission to ensure window is ready and React listeners are registered
        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
            if let Err(e) = app_handle.emit("first-launch-detected", ()) {
                error!("Failed to emit first-launch-detected: {}", e);
            }
        });
    }
    Ok(())
}

/// Default local models for a fresh install: the built-in summary engine with the
/// model recommended for this machine, and Parakeet for transcription.
pub async fn seed_default_settings(pool: &sqlx::SqlitePool) {
    use crate::database::repositories::setting::SettingsRepository;

    let default_summary_model =
        crate::summary::summary_engine::commands::get_recommended_summary_model_for_current_system()
            .unwrap_or("qwen3.5:2b");
    if let Err(e) = SettingsRepository::save_model_config(
        pool,
        "builtin-ai",
        default_summary_model,
        "large-v3", // Default whisper model (unused for builtin but required)
        None,
    )
    .await
    {
        error!("Failed to set default summary model config: {}", e);
    }
    if let Err(e) = SettingsRepository::save_transcript_config(
        pool,
        "parakeet",
        crate::config::DEFAULT_PARAKEET_MODEL,
    )
    .await
    {
        error!("Failed to set default transcription model config: {}", e);
    }
}
