//! Quick add: a small always-on-top window for adding a task from any app, opened
//! with a global shortcut (default ⌥⌘Space, configurable in Settings).
//!
//! The window loads the `/quick-add` route. It is created on first use and hidden,
//! not closed, so a draft survives. The shortcut is stored in `ui.json` next to the
//! UI language.

use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_store::StoreExt;

pub const WINDOW_LABEL: &str = "quick-add";
pub const DEFAULT_SHORTCUT: &str = "Alt+Super+Space";
const STORE: &str = "ui.json";
const STORE_KEY: &str = "quickAddShortcut";

fn saved_shortcut<R: Runtime>(app: &AppHandle<R>) -> String {
    app.store(STORE)
        .ok()
        .and_then(|store| store.get(STORE_KEY))
        .and_then(|value| value.as_str().map(str::to_owned))
        .unwrap_or_else(|| DEFAULT_SHORTCUT.to_string())
}

/// Show the quick add window (creating it the first time) and focus it.
pub fn show<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let window = match app.get_webview_window(WINDOW_LABEL) {
        Some(window) => window,
        None => WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::App("quick-add".into()))
            .title("Quick add")
            .inner_size(480.0, 236.0)
            .resizable(false)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .center()
            .build()?,
    };
    window.show()?;
    window.set_focus()?;
    // Tell the page it was summoned, so it can refocus its input.
    window.emit("clueless://quick-add-shown", ())?;
    Ok(())
}

fn toggle<R: Runtime>(app: &AppHandle<R>) {
    let visible = app
        .get_webview_window(WINDOW_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    let result = if visible {
        app.get_webview_window(WINDOW_LABEL)
            .map(|w| w.hide())
            .unwrap_or(Ok(()))
    } else {
        show(app)
    };
    if let Err(e) = result {
        log::warn!("quick add window: {e}");
    }
}

fn register<R: Runtime>(app: &AppHandle<R>, shortcut: &str) -> Result<(), String> {
    let parsed: Shortcut = shortcut
        .parse()
        .map_err(|e| format!("invalid shortcut {shortcut:?}: {e}"))?;
    app.global_shortcut()
        .on_shortcut(parsed, |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                toggle(app);
            }
        })
        .map_err(|e| format!("could not register {shortcut:?}: {e}"))
}

/// Register the saved (or default) shortcut at startup. A failure (e.g. the shortcut
/// is taken by another app) is logged; the user can pick another in Settings.
pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    let shortcut = saved_shortcut(app);
    if let Err(e) = register(app, &shortcut) {
        log::warn!("quick add shortcut: {e}");
    }
}

#[tauri::command]
pub fn quick_add_shortcut_get<R: Runtime>(app: AppHandle<R>) -> String {
    saved_shortcut(&app)
}

/// Replace the global shortcut. The old one is released only after the new one is
/// registered, so a bad choice leaves the old shortcut working.
#[tauri::command]
pub fn quick_add_shortcut_set<R: Runtime>(app: AppHandle<R>, shortcut: String) -> Result<String, String> {
    let old = saved_shortcut(&app);
    if old == shortcut {
        return Ok(shortcut);
    }
    register(&app, &shortcut)?;
    if let Ok(parsed) = old.parse::<Shortcut>() {
        let _ = app.global_shortcut().unregister(parsed);
    }
    let store = app.store(STORE).map_err(|e| e.to_string())?;
    store.set(STORE_KEY, shortcut.clone());
    store.save().map_err(|e| e.to_string())?;
    Ok(shortcut)
}

#[tauri::command]
pub fn quick_add_show<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    show(&app).map_err(|e| e.to_string())
}
