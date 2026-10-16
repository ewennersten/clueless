pub mod ollama;
pub mod commands;
pub mod metadata;

pub use ollama::*;
// Don't re-export commands to avoid conflicts - lib.rs will import directly

/// Ollama's default endpoint. Clueless treats Ollama as local: talking to it is only
/// private when it runs on this computer.
pub const DEFAULT_OLLAMA_ENDPOINT: &str = "http://localhost:11434";

/// Whether an Ollama endpoint points at this computer (localhost, 127.0.0.0/8 or ::1).
pub fn is_loopback_endpoint(endpoint: &str) -> bool {
    let Ok(url) = url::Url::parse(endpoint.trim()) else {
        return false;
    };
    match url.host() {
        Some(url::Host::Domain(domain)) => domain.eq_ignore_ascii_case("localhost"),
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

/// Log a warning when an Ollama request is about to leave this computer.
pub fn warn_if_not_loopback(endpoint: &str) {
    if !is_loopback_endpoint(endpoint) {
        log::warn!(
            "Ollama endpoint {} is not on this computer; meeting text will be sent over the network",
            endpoint
        );
    }
}

/// Lets the settings UI warn when the configured Ollama endpoint is not local.
#[tauri::command]
pub fn ollama_is_local_endpoint(endpoint: String) -> bool {
    is_loopback_endpoint(&endpoint)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_detection() {
        assert!(is_loopback_endpoint(DEFAULT_OLLAMA_ENDPOINT));
        assert!(is_loopback_endpoint("http://127.0.0.1:11434"));
        assert!(is_loopback_endpoint("http://127.1.2.3:8080/"));
        assert!(is_loopback_endpoint("http://[::1]:11434"));
        assert!(is_loopback_endpoint("http://LOCALHOST:11434"));
        assert!(!is_loopback_endpoint("http://192.168.1.10:11434"));
        assert!(!is_loopback_endpoint("https://ollama.example.com"));
        assert!(!is_loopback_endpoint("http://localhost.example.com"));
        assert!(!is_loopback_endpoint("not a url"));
    }
}
