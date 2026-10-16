use chrono::{SecondsFormat, Utc};

/// A new entity id: a lowercase UUID v4 without prefix.
pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// The current time as ISO-8601 UTC with milliseconds, e.g. `2026-10-16T09:30:00.123Z`.
///
/// Every timestamp column is written through this helper so that text ordering and
/// comparison are consistent.
pub fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn now_iso_has_millis_and_z() {
        let ts = now_iso();
        assert_eq!(ts.len(), 24, "{ts}");
        assert!(ts.ends_with('Z'));
        assert_eq!(&ts[19..20], ".");
    }

    #[test]
    fn ids_are_uuid_v4() {
        let id = new_id();
        assert_eq!(id.len(), 36);
        assert_eq!(&id[14..15], "4");
    }
}
