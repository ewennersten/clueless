//! Repositories: one module per aggregate.
//!
//! Every function takes `&mut SqliteConnection` and is meant to run inside a
//! transaction owned by the caller ([`crate::Store`]). Every mutating function writes
//! to the activity log before it returns.

pub mod board_tasks;
pub mod boards;
pub mod checklist;
pub mod columns;
pub mod comments;
pub mod completion;
pub mod people;
pub mod properties;
pub mod search;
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
