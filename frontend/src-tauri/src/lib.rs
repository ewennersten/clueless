use std::sync::Mutex as StdMutex;
// Removed unused import

// Performance optimization: Conditional logging macros for hot paths
#[cfg(debug_assertions)]
macro_rules! perf_debug {
    ($($arg:tt)*) => {
        log::debug!($($arg)*)
    };
}

#[cfg(not(debug_assertions))]
macro_rules! perf_debug {
    ($($arg:tt)*) => {};
}

#[cfg(debug_assertions)]
macro_rules! perf_trace {
    ($($arg:tt)*) => {
        log::trace!($($arg)*)
    };
}

#[cfg(not(debug_assertions))]
macro_rules! perf_trace {
    ($($arg:tt)*) => {};
}

// Make these macros available to other modules
pub(crate) use perf_debug;
pub(crate) use perf_trace;

// Re-export async logging macros for external use (removed due to macro conflicts)

pub mod api;
pub mod audio;
pub mod clueless_commands;
pub mod config;
pub mod database;
pub mod notifications;
pub mod ollama;
pub mod parakeet_engine;
pub mod quick_add;
pub mod meetings;
pub mod mic_prompt;
pub mod state;
pub mod summary;
pub mod tray;
pub mod whisper_engine;

use audio::{list_audio_devices, AudioDevice};
use log::info as log_info;
use std::sync::Arc;
use tauri::Manager;

#[cfg(target_os = "windows")]
static ONNX_RUNTIME_INIT_ERROR: std::sync::OnceLock<String> = std::sync::OnceLock::new();

pub(crate) fn ensure_onnx_runtime_available() -> anyhow::Result<()> {
    #[cfg(target_os = "windows")]
    if let Some(error) = ONNX_RUNTIME_INIT_ERROR.get() {
        anyhow::bail!("{error}");
    }

    Ok(())
}

#[cfg(target_os = "windows")]
fn catch_onnx_runtime_init<F, E>(init: F) -> Result<(), String>
where
    F: FnOnce() -> Result<(), E>,
    E: std::fmt::Display,
{
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(init)) {
        Ok(result) => result.map_err(|error| error.to_string()),
        Err(payload) => {
            let message = payload
                .downcast_ref::<&str>()
                .copied()
                .or_else(|| payload.downcast_ref::<String>().map(String::as_str))
                .unwrap_or("unknown panic");
            Err(format!("ONNX Runtime initialization panicked: {message}"))
        }
    }
}

#[cfg(target_os = "windows")]
fn record_onnx_runtime_failure(error: String) {
    log::error!("{error}");
    let _ = ONNX_RUNTIME_INIT_ERROR.set(error);
}

#[cfg(all(test, target_os = "windows"))]
mod onnx_runtime_tests {
    use super::catch_onnx_runtime_init;

    #[test]
    fn catch_onnx_runtime_init_converts_errors_and_panics() {
        assert!(catch_onnx_runtime_init(|| Ok::<(), &str>(())).is_ok());
        assert_eq!(
            catch_onnx_runtime_init(|| Err::<(), _>("initializer error")),
            Err("initializer error".to_string())
        );

        let error = catch_onnx_runtime_init(|| -> Result<(), &str> {
            panic!("synthetic loader panic");
        })
        .unwrap_err();
        assert!(error.contains("synthetic loader panic"));
    }
}

#[tauri::command]
async fn get_audio_devices() -> Result<Vec<AudioDevice>, String> {
    list_audio_devices()
        .await
        .map_err(|e| format!("Failed to list audio devices: {}", e))
}

// Language the live Whisper path transcribes in. Nothing sets it any more; the
// meetings use their own language (MeetingPrefs) for the fine pass.
static LANGUAGE_PREFERENCE: std::sync::LazyLock<StdMutex<String>> =
    std::sync::LazyLock::new(|| StdMutex::new("sv".to_string()));

pub fn get_language_preference_internal() -> Option<String> {
    LANGUAGE_PREFERENCE.lock().ok().map(|lang| lang.clone())
}

pub fn run() {
    log::set_max_level(log::LevelFilter::Info);

    let mut builder = tauri::Builder::default();

    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            log_info!(
                "Second app instance requested with args: {:?}, cwd: {:?}",
                args,
                cwd
            );

            tray::focus_main_window(app);
        }));
    }

    builder
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(summary::summary_engine::ModelManagerState(Arc::new(tokio::sync::Mutex::new(None))))
        .setup(|_app| {
            #[cfg(target_os = "windows")]
            match _app.path().resolve(
                "onnxruntime.dll",
                tauri::path::BaseDirectory::Resource,
            ) {
                Ok(runtime_path) => {
                    match catch_onnx_runtime_init(|| {
                        ort::init_from(runtime_path.to_string_lossy().into_owned())
                            .with_telemetry(false)
                            .commit()
                            .map(|_| ())
                    }) {
                        Ok(()) => log::info!(
                            "Initialized bundled ONNX Runtime from {}",
                            runtime_path.display()
                        ),
                        Err(error) => record_onnx_runtime_failure(format!(
                            "Failed to initialize bundled ONNX Runtime from {}: {}",
                            runtime_path.display(),
                            error
                        )),
                    }
                }
                Err(error) => record_onnx_runtime_failure(format!(
                    "Failed to resolve bundled ONNX Runtime resource: {}",
                    error
                )),
            };

            log::info!("Application setup complete");

            // Quick add from any app on a global shortcut.
            quick_add::setup(_app.handle());

            // Ask to record when another app starts using the microphone.
            mic_prompt::setup(_app.handle());

            // Initialize system tray
            if let Err(e) = tray::create_tray(_app.handle()) {
                log::error!("Failed to create system tray: {}", e);
            }

            // Set models directory to use app_data_dir (unified storage location)
            whisper_engine::commands::set_models_directory(&_app.handle());

            // Initialize Whisper engine on startup
            tauri::async_runtime::spawn(async {
                if let Err(e) = whisper_engine::commands::whisper_init().await {
                    log::error!("Failed to initialize Whisper engine on startup: {}", e);
                }
            });

            // Set Parakeet models directory
            parakeet_engine::commands::set_models_directory(&_app.handle());

            // Initialize Parakeet engine on startup
            tauri::async_runtime::spawn(async {
                if let Err(e) = parakeet_engine::commands::parakeet_init().await {
                    log::error!("Failed to initialize Parakeet engine on startup: {}", e);
                }
            });

            // Initialize ModelManager for summary engine (async, non-blocking)
            let app_handle_for_model_manager = _app.handle().clone();
            tauri::async_runtime::spawn(async move {
                match summary::summary_engine::commands::init_model_manager_at_startup(&app_handle_for_model_manager).await {
                    Ok(_) => log::info!("ModelManager initialized successfully at startup"),
                    Err(e) => {
                        log::warn!("Failed to initialize ModelManager at startup: {}", e);
                        log::warn!("ModelManager will be lazy-initialized on first use");
                    }
                }
            });

            // Initialize database (handles first launch detection and conditional setup)
            tauri::async_runtime::block_on(async {
                database::setup::initialize_database_on_startup(&_app.handle()).await
            })
            .expect("Failed to initialize database");

            // Meetings: crash cleanup, processing queue, recorder and its shortcut
            // (after the database).
            meetings::setup(_app.handle());

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    if let Err(e) = window.hide() {
                        log::error!("Failed to hide main window on close request: {}", e);
                    } else {
                        log::info!("Main window hidden to tray on close request");
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            // Clueless data model (crates/clueless-core via clueless_commands)
            clueless_commands::boards_list,
            clueless_commands::board_create,
            clueless_commands::board_update,
            clueless_commands::board_reorder,
            clueless_commands::board_set_archived,
            clueless_commands::board_view,
            clueless_commands::board_list_settings_set,
            clueless_commands::board_card_field_set,
            clueless_commands::task_card_field_set,
            quick_add::quick_add_shortcut_get,
            quick_add::quick_add_shortcut_set,
            quick_add::quick_add_show,
            mic_prompt::mic_prompt_answer,
            meetings::prefs::meeting_prefs_get,
            meetings::prefs::meeting_prefs_set,
            meetings::models::meeting_models_status,
            meetings::models::meeting_model_download,
            meetings::commands::recording_start,
            meetings::commands::recording_stop,
            meetings::commands::recording_pause,
            meetings::commands::recording_resume,
            meetings::commands::recording_status,
            meetings::commands::recording_switch_mic,
            meetings::commands::meeting_reanalyze,
            meetings::commands::summary_model_ready,
            clueless_commands::column_create,
            clueless_commands::column_update,
            clueless_commands::column_reorder,
            clueless_commands::column_delete,
            clueless_commands::tasks_list,
            clueless_commands::task_get,
            clueless_commands::task_create,
            clueless_commands::task_update,
            clueless_commands::tasks_trash,
            clueless_commands::tasks_restore,
            clueless_commands::tasks_delete_forever,
            clueless_commands::trash_list,
            clueless_commands::trash_empty,
            clueless_commands::task_set_completed,
            clueless_commands::task_add_to_board,
            clueless_commands::task_remove_from_board,
            clueless_commands::task_move,
            clueless_commands::properties_list,
            clueless_commands::property_create,
            clueless_commands::property_update,
            clueless_commands::property_reorder,
            clueless_commands::property_set_archived,
            clueless_commands::property_value_count,
            clueless_commands::property_delete,
            clueless_commands::option_create,
            clueless_commands::option_update,
            clueless_commands::option_reorder,
            clueless_commands::option_delete,
            clueless_commands::board_property_set,
            clueless_commands::board_property_remove,
            clueless_commands::board_property_reorder,
            clueless_commands::property_value_set,
            clueless_commands::checklist_add,
            clueless_commands::checklist_update_text,
            clueless_commands::checklist_toggle,
            clueless_commands::checklist_move,
            clueless_commands::checklist_delete,
            clueless_commands::comment_add,
            clueless_commands::comment_update,
            clueless_commands::comment_delete,
            clueless_commands::people_list,
            clueless_commands::person_get_me,
            clueless_commands::person_create,
            clueless_commands::person_update,
            clueless_commands::person_delete,
            clueless_commands::meetings_list,
            clueless_commands::meeting_get,
            clueless_commands::meeting_update,
            clueless_commands::speaker_assign,
            meetings::commands::meeting_delete,
            clueless_commands::meetings_search,
            clueless_commands::segment_correct,
            clueless_commands::transcript_apply_word,
            clueless_commands::transcript_correction_undo,
            clueless_commands::vocabulary_list,
            clueless_commands::vocabulary_add,
            clueless_commands::vocabulary_delete,
            clueless_commands::suggestions_list,
            clueless_commands::suggestion_update,
            meetings::commands::suggestion_accept,
            meetings::commands::suggestion_dismiss,
            meetings::commands::suggestion_restore,
            meetings::commands::suggestions_accept_all,
            clueless_commands::inbox_count,
            clueless_commands::activity_for_task,
            clueless_commands::search_tasks,
            // Desktop commands the Settings page and the tray use (lib/desktop.ts)
            get_audio_devices,
            audio::recording_preferences::get_recording_preferences,
            audio::recording_preferences::set_recording_preferences,
            ollama::get_ollama_models,
            ollama::ollama_is_local_endpoint,
            tray::refresh_tray_menu,
            api::api_get_model_config,
            api::api_save_model_config,
            summary::summary_engine::commands::builtin_ai_list_models,
            summary::summary_engine::commands::builtin_ai_download_model,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app_handle, event| {
            match event {
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Reopen { .. } => {
                    tray::focus_main_window(_app_handle);
                }
                tauri::RunEvent::Exit => {
                    log::info!("Application exiting, cleaning up resources...");
                    tauri::async_runtime::block_on(async {
                        // No temporary audio outlives the app (before the database closes).
                        if let Ok(cache) = _app_handle.path().app_cache_dir() {
                            let store = meetings::recorder::store(_app_handle).ok();
                            let recording = meetings::recorder::status(_app_handle).meeting_id;
                            meetings::queue::quit(store.as_ref(), &meetings::temp_audio::root(&cache), recording).await;
                        }

                        // Clean up database connection and checkpoint WAL
                        if let Some(app_state) = _app_handle.try_state::<state::AppState>() {
                            log::info!("Starting database cleanup...");
                            if let Err(e) = app_state.db_manager.cleanup().await {
                                log::error!("Failed to cleanup database: {}", e);
                            } else {
                                log::info!("Database cleanup completed successfully");
                            }
                        } else {
                            log::warn!("AppState not available for database cleanup (likely first launch)");
                        }

                        // Clean up sidecar
                        log::info!("Cleaning up sidecar...");
                        if let Err(e) = summary::summary_engine::force_shutdown_sidecar().await {
                            log::error!("Failed to force shutdown sidecar: {}", e);
                        }
                    });
                    log::info!("Application cleanup complete");
                }
                _ => {}
            }
        });
}
