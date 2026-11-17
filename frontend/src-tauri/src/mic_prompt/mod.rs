//! Mic prompt: when another app starts using the microphone and Clueless is idle, a
//! small banner at the top of the screen asks whether to record (macOS only).
//!
//! A 1 s loop feeds the apps on the mic into [`watch::MicWatch`] and shows or hides
//! the `mic-prompt` window (route `/mic-prompt`); the page answers with
//! [`mic_prompt_answer`].

pub mod watch;

#[cfg(target_os = "macos")]
pub mod macos;

use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime};

use crate::meetings::{prefs, recorder};
use watch::{MicUser, MicWatch};

pub const WINDOW_LABEL: &str = "mic-prompt";
/// `{ bundleId, name }` to the banner each time it is shown.
pub const SHOWN_EVENT: &str = "clueless://mic-prompt";

/// The watcher and the app its banner is showing for.
type Watch = Mutex<(MicWatch, Option<MicUser>)>;

#[derive(Debug, PartialEq)]
enum Answer {
    Record,
    Later,
    Ignore,
}

fn parse_answer(answer: &str) -> Option<Answer> {
    match answer {
        "record" => Some(Answer::Record),
        "later" => Some(Answer::Later),
        "ignore" => Some(Answer::Ignore),
        _ => None,
    }
}

/// Start the 1 s watch loop. If the process list is unavailable (macOS < 14) it
/// logs once and stops; the rest of the app is unaffected.
#[cfg(target_os = "macos")]
pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    app.manage::<Watch>(Mutex::new((MicWatch::new(), None)));
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let own_pid = std::process::id() as i32;
        let mut every_second = tokio::time::interval(std::time::Duration::from_secs(1));
        loop {
            every_second.tick().await;
            match macos::mic_users(own_pid) {
                Ok(users) => banner::tick(&app, &users),
                Err(e) => {
                    log::warn!("mic prompt is off: {e}");
                    return;
                }
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn setup<R: Runtime>(_app: &AppHandle<R>) {}

fn hide<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    app.get_webview_window(WINDOW_LABEL)
        .map_or(Ok(()), |window| window.hide())
}

/// The banner's answer: `record`, `later` or `ignore`. Acts on the banner showing
/// now; without one it does nothing.
#[tauri::command]
pub async fn mic_prompt_answer<R: Runtime>(app: AppHandle<R>, answer: String) -> Result<(), String> {
    let answer = parse_answer(&answer).ok_or_else(|| format!("unknown answer {answer:?}"))?;
    let Some(state) = app.try_state::<Watch>() else {
        return Ok(());
    };
    let shown = {
        let mut watch = state.lock().unwrap_or_else(|e| e.into_inner());
        watch.0.answered();
        watch.1.take()
    };
    hide(&app).map_err(|e| e.to_string())?;
    let Some(user) = shown else {
        return Ok(());
    };
    match answer {
        Answer::Record => recorder::start_quietly(&app).await,
        Answer::Later => {}
        Answer::Ignore => {
            let mut prefs = prefs::load(&app);
            // The list needs a label; an app without a name shows its bundle id.
            prefs.ignore_app(&user.bundle_id, user.name.as_deref().unwrap_or(&user.bundle_id));
            prefs::save(&app, &prefs)?;
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
mod banner {
    use std::time::Instant;

    // `Message::send_message`, not `msg_send!`: objc 0.2's macros trip `unexpected_cfgs`.
    use objc::runtime::{Object, Sel};
    use objc::Message;
    use tauri::{
        AppHandle, Emitter, Manager, PhysicalPosition, Runtime, WebviewUrl, WebviewWindow,
        WebviewWindowBuilder,
    };

    use super::watch::{Action, Context, MicUser};
    use super::{hide, prefs, recorder, Watch, SHOWN_EVENT, WINDOW_LABEL};

    const WIDTH: f64 = 380.0;
    /// Points between the menu bar and the banner.
    const GAP: f64 = 8.0;
    /// `NSWindowCollectionBehaviorFullScreenAuxiliary`.
    const FULL_SCREEN_AUXILIARY: usize = 1 << 8;

    /// One poll: feed the watcher and carry out its actions.
    pub fn tick<R: Runtime>(app: &AppHandle<R>, users: &[MicUser]) {
        let prefs = prefs::load(app);
        let ignored: Vec<String> = prefs
            .mic_prompt_ignored
            .into_iter()
            .map(|a| a.bundle_id)
            .collect();
        let cx = Context {
            enabled: prefs.mic_prompt,
            recording: recorder::status(app).meeting_id.is_some(),
            ignored: &ignored,
        };
        // Load the page while the watcher waits out its 2 s, so it hears the first
        // shown event.
        if cx.enabled && !users.is_empty() {
            if let Err(e) = window(app) {
                log::warn!("mic prompt window: {e}");
            }
        }
        let actions = {
            let state = app.state::<Watch>();
            let mut watch = state.lock().unwrap_or_else(|e| e.into_inner());
            let actions = watch.0.tick(Instant::now(), users, &cx);
            for action in &actions {
                watch.1 = match action {
                    Action::Show(user) => Some(user.clone()),
                    Action::Hide => None,
                };
            }
            actions
        };
        for action in actions {
            let result = match action {
                Action::Show(user) => show(app, &user),
                Action::Hide => hide(app),
            };
            if let Err(e) = result {
                log::warn!("mic prompt window: {e}");
            }
        }
    }

    /// The banner window, created hidden the first time.
    fn window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
        if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
            return Ok(window);
        }
        WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::App("mic-prompt".into()))
            .title("Clueless")
            .inner_size(WIDTH, 76.0)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .skip_taskbar(true)
            .focused(false)
            // The first click on a button answers, though Clueless is not active.
            .accept_first_mouse(true)
            .visible(false)
            .build()
    }

    /// Centered below the menu bar of the screen with the pointer (else the main one).
    fn position<R: Runtime>(app: &AppHandle<R>) -> Option<PhysicalPosition<i32>> {
        let monitor = app
            .cursor_position()
            .ok()
            .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
            .or_else(|| app.primary_monitor().ok().flatten())?;
        let scale = monitor.scale_factor();
        let width = (WIDTH * scale) as i32;
        Some(PhysicalPosition::new(
            monitor.position().x + (monitor.size().width as i32 - width) / 2,
            monitor.work_area().position.y + (GAP * scale) as i32,
        ))
    }

    fn show<R: Runtime>(app: &AppHandle<R>, user: &MicUser) -> tauri::Result<()> {
        let window = window(app)?;
        if let Some(position) = position(app) {
            window.set_position(position)?;
        }
        // Not Tauri's show(): it calls makeKeyAndOrderFront. orderFrontRegardless
        // shows the window without making it key, so the meeting app keeps the keyboard.
        let ns = window.clone();
        window.run_on_main_thread(move || {
            let Ok(ns_window) = ns.ns_window() else { return };
            unsafe {
                let ns_window = &*(ns_window as *const Object);
                // Tauri sets only canJoinAllSpaces; this also shows it over full-screen apps.
                let behavior: Result<usize, _> =
                    ns_window.send_message(Sel::register("collectionBehavior"), ());
                if let Ok(behavior) = behavior {
                    let _: Result<(), _> = ns_window.send_message(
                        Sel::register("setCollectionBehavior:"),
                        (behavior | FULL_SCREEN_AUXILIARY,),
                    );
                }
                let _: Result<(), _> =
                    ns_window.send_message(Sel::register("orderFrontRegardless"), ());
            }
        })?;
        window.emit_to(
            WINDOW_LABEL,
            SHOWN_EVENT,
            serde_json::json!({ "bundleId": user.bundle_id, "name": user.name }),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_answer_accepts_the_three_answers_only() {
        assert_eq!(parse_answer("record"), Some(Answer::Record));
        assert_eq!(parse_answer("later"), Some(Answer::Later));
        assert_eq!(parse_answer("ignore"), Some(Answer::Ignore));
        assert_eq!(parse_answer("Record"), None);
        assert_eq!(parse_answer(""), None);
        assert_eq!(parse_answer("stop"), None);
    }
}
