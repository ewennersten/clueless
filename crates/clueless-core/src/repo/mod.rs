//! Repositories: one module per aggregate.
//!
//! Every function takes `&mut SqliteConnection` and is meant to run inside a
//! transaction owned by the caller ([`crate::Store`]). Every mutating function writes
//! to the activity log before it returns.

pub mod board_tasks;
pub mod boards;
pub mod cards;
pub mod checklist;
pub mod columns;
pub mod comments;
pub mod completion;
pub mod corrections;
pub mod meetings;
pub mod people;
pub mod properties;
pub mod search;
pub mod suggestions;
pub mod tasks;
pub mod views;

use sqlx::SqliteConnection;

use crate::{CoreError, Result};

/// Trim a required text field, rejecting blanks with `code`.
pub(crate) fn required(value: &str, code: &'static str, what: &str) -> Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(CoreError::invalid(
            code,
            format!("{what} must not be empty"),
        ));
    }
    Ok(trimmed.to_string())
}

/// The board palette (`color_key` of boards, columns and property options). The
/// order is the order the color pickers show. Keep in sync with
/// `frontend/src/features/colors.ts`.
pub const COLOR_KEYS: [&str; 10] = [
    "plum",
    "tangerine",
    "pine",
    "signal",
    "grape",
    "cobalt",
    "orchid",
    "lemon",
    "indigo",
    "lime",
];

/// A required color key that must be in [`COLOR_KEYS`].
pub(crate) fn color(value: &str, what: &str) -> Result<String> {
    let key = required(value, "color_required", what)?;
    if !COLOR_KEYS.contains(&key.as_str()) {
        return Err(CoreError::invalid(
            "invalid_color",
            format!("{what} \"{key}\" is not in the palette"),
        ));
    }
    Ok(key)
}

/// An optional color key: `None` stays `None`, anything else must be in the palette.
pub(crate) fn optional_color(value: &Option<String>, what: &str) -> Result<Option<String>> {
    value.as_deref().map(|key| color(key, what)).transpose()
}

/// `(id, position)` pairs for one ordering scope, sorted by position.
pub(crate) async fn siblings(
    conn: &mut SqliteConnection,
    sql: &str,
    scope: &[&str],
) -> Result<Vec<(String, String)>> {
    let mut query = sqlx::query_as::<_, (String, String)>(sql);
    for value in scope {
        query = query.bind(*value);
    }
    Ok(query.fetch_all(conn).await?)
}
