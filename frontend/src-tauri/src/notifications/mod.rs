/// "“Title” is ready" in the UI language (like the tray: Swedish or English), with
/// "— analysis failed" when the analysis did.
pub fn meeting_ready<R: tauri::Runtime>(app: &tauri::AppHandle<R>, title: Option<&str>, analysis_failed: bool) {
    use tauri_plugin_notification::NotificationExt;
    let swedish = crate::tray::ui_language(app).as_deref() == Some("sv");
    let text = ready_text(swedish, title, analysis_failed);
    if let Err(e) = app.notification().builder().title(text).show() {
        log::warn!("meeting ready notification: {e}");
    }
}

fn ready_text(swedish: bool, title: Option<&str>, analysis_failed: bool) -> String {
    let title = title.map(str::trim).filter(|t| !t.is_empty());
    let ready = match (swedish, title) {
        (true, Some(title)) => format!("”{title}” är klart"),
        (true, None) => "Mötet är klart".to_string(),
        (false, Some(title)) => format!("“{title}” is ready"),
        (false, None) => "The meeting is ready".to_string(),
    };
    match (analysis_failed, swedish) {
        (false, _) => ready,
        (true, true) => format!("{ready} – analysen misslyckades"),
        (true, false) => format!("{ready} — analysis failed"),
    }
}

#[cfg(test)]
mod tests {
    use super::ready_text;

    #[test]
    fn ready_text_says_when_the_analysis_failed() {
        assert_eq!(ready_text(true, Some(" Planering "), false), "”Planering” är klart");
        assert_eq!(ready_text(true, None, true), "Mötet är klart – analysen misslyckades");
        assert_eq!(ready_text(false, Some("Standup"), true), "“Standup” is ready — analysis failed");
        assert_eq!(ready_text(false, Some(""), false), "The meeting is ready");
    }
}
