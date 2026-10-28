/// "“Title” is ready" in the UI language (like the tray: Swedish or English).
pub fn meeting_ready<R: tauri::Runtime>(app: &tauri::AppHandle<R>, title: Option<&str>) {
    use tauri_plugin_notification::NotificationExt;
    let title = title.map(str::trim).filter(|t| !t.is_empty());
    let text = match (crate::tray::ui_language(app).as_deref(), title) {
        (Some("sv"), Some(title)) => format!("”{title}” är klart"),
        (Some("sv"), None) => "Mötet är klart".to_string(),
        (_, Some(title)) => format!("“{title}” is ready"),
        (_, None) => "The meeting is ready".to_string(),
    };
    if let Err(e) = app.notification().builder().title(text).show() {
        log::warn!("meeting ready notification: {e}");
    }
}
