//! Locating the ffmpeg executable.
//!
//! Clueless bundles ffmpeg as a sidecar (prepared at build time, see
//! build/ffmpeg.rs) and never downloads it at runtime. A system-wide ffmpeg on
//! PATH is used only as a fallback, e.g. in unusual development setups.

use log::{debug, error};
use once_cell::sync::Lazy;
use std::path::PathBuf;
use which::which;

#[cfg(not(windows))]
const EXECUTABLE_NAME: &str = "ffmpeg";

#[cfg(windows)]
const EXECUTABLE_NAME: &str = "ffmpeg.exe";

static FFMPEG_PATH: Lazy<Option<PathBuf>> = Lazy::new(find_ffmpeg_path_internal);

pub fn find_ffmpeg_path() -> Option<PathBuf> {
    FFMPEG_PATH.as_ref().cloned()
}

fn find_ffmpeg_path_internal() -> Option<PathBuf> {
    if let Some(exe_folder) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) {
        // The bundled sidecar sits next to the app executable (Tauri externalBin).
        let bundled = exe_folder.join(EXECUTABLE_NAME);
        if bundled.is_file() {
            debug!("Found bundled ffmpeg: {:?}", bundled);
            return Some(bundled);
        }

        #[cfg(target_os = "macos")]
        {
            let in_resources = exe_folder.join("../Resources").join(EXECUTABLE_NAME);
            if in_resources.is_file() {
                debug!("Found ffmpeg in Resources: {:?}", in_resources);
                return Some(in_resources);
            }
        }

        #[cfg(target_os = "linux")]
        {
            let in_lib = exe_folder.join("lib").join(EXECUTABLE_NAME);
            if in_lib.is_file() {
                debug!("Found ffmpeg in lib: {:?}", in_lib);
                return Some(in_lib);
            }
        }
    }

    if let Ok(path) = which(EXECUTABLE_NAME) {
        debug!("Using system ffmpeg from PATH: {:?}", path);
        return Some(path);
    }

    error!("ffmpeg not found: the bundled sidecar is missing and there is none on PATH");
    None
}
