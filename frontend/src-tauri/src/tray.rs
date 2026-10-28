use std::sync::atomic::{AtomicI64, Ordering};

use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager, Runtime,
};

/// Pending suggestions, as last read by `refresh_inbox`.
static INBOX_COUNT: AtomicI64 = AtomicI64::new(0);

/// Re-read the inbox count and rebuild the menu when it changed. Called on every
/// meeting change and after a suggestion is accepted or dismissed.
pub async fn refresh_inbox<R: Runtime>(app: &AppHandle<R>) {
    let Ok(store) = crate::meetings::recorder::store(app) else { return };
    match store.inbox_count().await {
        Ok(n) if INBOX_COUNT.swap(n, Ordering::Relaxed) != n => update_tray_menu(app),
        Ok(_) => {}
        Err(e) => log::warn!("Tray: inbox count not read: {e}"),
    }
}

#[derive(Debug, Clone)]
pub enum RecordingState {
    Stopped,
    Starting,
    Recording,
    Pausing,
    Paused,
    Resuming,
    Stopping,
}

pub fn create_tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let menu = build_menu(app, RecordingState::Stopped)?;

    TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("Clueless")
        .icon(app.default_window_icon().unwrap().clone())
        .on_menu_event(|app, event| handle_menu_event(app, event.id.as_ref()))
        .build(app)?;

    // Update tray menu with actual recording state after creation
    update_tray_menu(app);

    Ok(())
}

fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, item_id: &str) {
    match item_id {
        "start_recording" => start_recording_handler(app),
        "pause_recording" => pause_recording_handler(app, true),
        "resume_recording" => pause_recording_handler(app, false),
        "stop_recording" => stop_recording_handler(app),
        "open_window" => focus_main_window(app),
        "inbox" => show_main_window_at(app, "/inbox"),
        "settings" => show_main_window_at(app, "/settings"),
        "quit" => app.exit(0),
        _ => {}
    }
}

fn start_recording_handler<R: Runtime>(app: &AppHandle<R>) {
    set_tray_state(app, RecordingState::Starting);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        crate::meetings::recorder::start_and_show(&app).await;
        update_tray_menu(&app);
    });
}

fn pause_recording_handler<R: Runtime>(app: &AppHandle<R>, paused: bool) {
    set_tray_state(app, if paused { RecordingState::Pausing } else { RecordingState::Resuming });
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::meetings::recorder::set_paused(&app, paused).await {
            log::error!("Tray: pause/resume failed: {}", e.message);
        }
        update_tray_menu(&app);
    });
}

fn stop_recording_handler<R: Runtime>(app: &AppHandle<R>) {
    set_tray_state(app, RecordingState::Stopping);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::meetings::recorder::stop(&app).await {
            log::error!("Tray: stop failed: {}", e.message);
        }
        update_tray_menu(&app);
    });
}

pub fn set_tray_state<R: Runtime>(app: &AppHandle<R>, state: RecordingState) {
    match build_menu(app, state) {
        Ok(menu) => {
            if let Some(tray) = app.tray_by_id("main-tray") {
                let _ = tray.set_menu(Some(menu));
            }
        }
        Err(e) => log::error!("Tray: failed to build menu: {}", e),
    }
}

fn current_recording_state<R: Runtime>(app: &AppHandle<R>) -> RecordingState {
    let status = crate::meetings::recorder::status(app);
    match (status.meeting_id, status.paused) {
        (None, _) => RecordingState::Stopped,
        (Some(_), true) => RecordingState::Paused,
        (Some(_), false) => RecordingState::Recording,
    }
}

/// Rebuild the menu for the recorder's current state.
pub fn update_tray_menu<R: Runtime>(app: &AppHandle<R>) {
    set_tray_state(app, current_recording_state(app));
}

/// Recording icon (template, with a dot) and tooltip while recording; the app icon otherwise.
pub fn set_recording_indicator<R: Runtime>(app: &AppHandle<R>, recording: bool) {
    let Some(tray) = app.tray_by_id("main-tray") else { return };
    let (icon, tooltip) = if recording {
        (Some(tauri::include_image!("icons/tray-recording.png")), labels(app).recording)
    } else {
        (app.default_window_icon().cloned(), "Clueless")
    };
    if let Err(e) = tray.set_icon(icon) {
        log::error!("Tray: failed to set icon: {}", e);
    }
    let _ = tray.set_icon_as_template(recording);
    let _ = tray.set_tooltip(Some(tooltip));
}

fn build_menu<R: Runtime>(
    app: &AppHandle<R>,
    state: RecordingState,
) -> tauri::Result<tauri::menu::Menu<R>> {
    let l = labels(app);
    let mut builder = MenuBuilder::new(app);

    match state {
        RecordingState::Stopped => {
            builder = builder
                .item(&MenuItemBuilder::with_id("start_recording", l.start_recording).build(app)?);
        }
        RecordingState::Starting => {
            builder = builder.item(
                &MenuItemBuilder::new(l.starting)
                    .enabled(false)
                    .build(app)?,
            );
        }
        RecordingState::Recording => {
            builder = builder
                .item(&MenuItemBuilder::with_id("pause_recording", l.pause_recording).build(app)?)
                .item(&MenuItemBuilder::with_id("stop_recording", l.stop_recording).build(app)?);
        }
        RecordingState::Pausing => {
            builder = builder
                .item(
                    &MenuItemBuilder::new(l.pausing)
                        .enabled(false)
                        .build(app)?,
                )
                .item(&MenuItemBuilder::with_id("stop_recording", l.stop_recording).build(app)?);
        }
        RecordingState::Paused => {
            builder = builder
                .item(
                    &MenuItemBuilder::with_id("resume_recording", l.resume_recording)
                        .build(app)?,
                )
                .item(&MenuItemBuilder::with_id("stop_recording", l.stop_recording).build(app)?);
        }
        RecordingState::Resuming => {
            builder = builder
                .item(
                    &MenuItemBuilder::new(l.resuming)
                        .enabled(false)
                        .build(app)?,
                )
                .item(&MenuItemBuilder::with_id("stop_recording", l.stop_recording).build(app)?);
        }
        RecordingState::Stopping => {
            builder = builder.item(
                &MenuItemBuilder::new(l.stopping)
                    .enabled(false)
                    .build(app)?,
            );
        }
    }

    builder
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&MenuItemBuilder::with_id("open_window", l.open_window).build(app)?)
        .item(&MenuItemBuilder::with_id("inbox", inbox_label(l, INBOX_COUNT.load(Ordering::Relaxed))).build(app)?)
        .item(&MenuItemBuilder::with_id("settings", l.settings).build(app)?)
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&MenuItemBuilder::with_id("quit", l.quit).build(app)?)
        .build()
}

pub(crate) fn focus_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        if let Err(e) = window.unminimize() {
            log::error!("Failed to unminimize main window: {}", e);
        }

        if let Err(e) = window.show() {
            log::error!("Failed to show main window: {}", e);
        }

        if let Err(e) = window.set_focus() {
            log::error!("Failed to focus main window: {}", e);
        }

        if let Err(e) = window.eval("window.focus()") {
            log::error!("Failed to focus main webview: {}", e);
        }
    } else {
        log::warn!("Could not find main window");
    }
}

/// Show the main window on `path` (an app route such as "/meeting?id=…").
pub(crate) fn show_main_window_at<R: Runtime>(app: &AppHandle<R>, path: &str) {
    focus_main_window(app);
    if let Some(window) = app.get_webview_window("main") {
        let script = format!("window.location.assign({})", serde_json::Value::from(path));
        if let Err(e) = window.eval(&script) {
            log::error!("Failed to navigate the main window: {}", e);
        }
    }
}

/// Tray menu texts. The tray follows the UI language saved in `ui.json`
/// (see frontend/src/i18n), falling back to English.
struct TrayLabels {
    start_recording: &'static str,
    starting: &'static str,
    pause_recording: &'static str,
    stop_recording: &'static str,
    pausing: &'static str,
    resume_recording: &'static str,
    resuming: &'static str,
    stopping: &'static str,
    open_window: &'static str,
    /// `{n}` is the number of pending suggestions.
    inbox: &'static str,
    settings: &'static str,
    quit: &'static str,
    /// Tooltip while recording.
    recording: &'static str,
}

fn inbox_label(labels: &TrayLabels, count: i64) -> String {
    labels.inbox.replace("{n}", &count.to_string())
}

const LABELS_EN: TrayLabels = TrayLabels {
    start_recording: "Start Recording",
    starting: "🔄 Starting Recording…",
    pause_recording: "⏸ Pause Recording",
    stop_recording: "⏹ Stop Recording",
    pausing: "⏸ Pausing…",
    resume_recording: "▶ Resume Recording",
    resuming: "▶ Resuming…",
    stopping: "⏹ Stopping…",
    open_window: "Open Clueless",
    inbox: "Inbox ({n})",
    settings: "Settings",
    quit: "Quit",
    recording: "Recording…",
};

const LABELS_SV: TrayLabels = TrayLabels {
    start_recording: "Starta inspelning",
    starting: "🔄 Startar inspelning…",
    pause_recording: "⏸ Pausa inspelning",
    stop_recording: "⏹ Stoppa inspelning",
    pausing: "⏸ Pausar…",
    resume_recording: "▶ Fortsätt inspelning",
    resuming: "▶ Fortsätter…",
    stopping: "⏹ Stoppar…",
    open_window: "Öppna Clueless",
    inbox: "Inkorg ({n})",
    settings: "Inställningar",
    quit: "Avsluta",
    recording: "Spelar in…",
};

/// The UI language saved in `ui.json`, if any.
pub(crate) fn ui_language<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    use tauri_plugin_store::StoreExt;
    app.store("ui.json")
        .ok()
        .and_then(|store| store.get("language"))
        .and_then(|value| value.as_str().map(str::to_owned))
}

fn labels<R: Runtime>(app: &AppHandle<R>) -> &'static TrayLabels {
    match ui_language(app).as_deref() {
        Some("sv") => &LABELS_SV,
        _ => &LABELS_EN,
    }
}

/// Rebuild the tray menu, e.g. after the UI language changed.
#[tauri::command]
pub fn refresh_tray_menu<R: Runtime>(app: AppHandle<R>) {
    update_tray_menu(&app);
}
