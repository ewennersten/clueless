//! Which apps are using the microphone right now: CoreAudio's process object list
//! (macOS 14+, no permission needed) and the app names from `NSRunningApplication`.

use cidre::core_audio::hardware::System;
use cidre::{ns, objc};

use super::watch::MicUser;

/// The apps with a running input, one per bundle id, without `own_pid`. An error
/// means the process list is unavailable (macOS < 14).
pub fn mic_users(own_pid: i32) -> Result<Vec<MicUser>, String> {
    // The name lookups autorelease; the poll thread has no pool of its own.
    objc::ar_pool(|| {
        let processes = System::processes().map_err(|e| format!("audio process list: {e:?}"))?;
        let mut users: Vec<MicUser> = Vec::new();
        for p in &processes {
            let Ok(pid) = p.pid() else { continue };
            if pid == own_pid || !matches!(p.is_running_input(), Ok(true)) {
                continue;
            }
            let Ok(bundle_id) = p.bundle_id().map(|id| id.to_string()) else {
                continue;
            };
            if bundle_id.is_empty() || users.iter().any(|u| u.bundle_id == bundle_id) {
                continue;
            }
            let name = match owner_bundle_id(&bundle_id) {
                Some(owner) => ns::RunningApp::with_bundle_id(&ns::String::with_str(owner))
                    .get(0)
                    .ok()
                    .and_then(|app| app.localized_name()),
                None => ns::RunningApp::with_pid(pid).and_then(|app| app.localized_name()),
            };
            users.push(MicUser {
                bundle_id,
                name: name.map(|n| n.to_string()),
            });
        }
        Ok(users)
    })
}

/// For a helper process (`com.google.Chrome.helper`, `….helper.renderer`), the
/// bundle id of the app it belongs to.
fn owner_bundle_id(bundle_id: &str) -> Option<&str> {
    bundle_id
        .strip_suffix(".helper")
        .or_else(|| bundle_id.find(".helper.").map(|i| &bundle_id[..i]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helper_bundle_ids_map_to_their_app() {
        assert_eq!(owner_bundle_id("com.google.Chrome.helper"), Some("com.google.Chrome"));
        assert_eq!(
            owner_bundle_id("com.google.Chrome.helper.renderer"),
            Some("com.google.Chrome")
        );
        assert_eq!(owner_bundle_id("com.microsoft.teams2"), None);
        assert_eq!(owner_bundle_id("com.apple.WebKit.GPU"), None);
        assert_eq!(owner_bundle_id("com.example.helpers"), None);
    }

    /// Lists the real mic users; run with `--ignored --nocapture` while an app
    /// holds the microphone.
    #[test]
    #[ignore]
    fn lists_mic_users_without_panicking() {
        println!("{:?}", mic_users(std::process::id() as i32));
    }
}
