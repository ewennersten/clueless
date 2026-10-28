//! The append-only activity log. Every mutation in [`crate::repo`] calls [`record`]
//! inside the same transaction as the change it describes.

use serde_json::{Map, Value};
use sqlx::{FromRow, SqliteConnection};

use crate::model::ActivityEntry;
use crate::util::{new_id, now_iso};
use crate::Result;

pub async fn record(
    conn: &mut SqliteConnection,
    task_id: Option<&str>,
    entity_type: &str,
    entity_id: &str,
    action: &str,
    payload: Value,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO activity_log (id, task_id, entity_type, entity_id, action, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(new_id())
    .bind(task_id)
    .bind(entity_type)
    .bind(entity_id)
    .bind(action)
    .bind(payload.to_string())
    .bind(now_iso())
    .execute(conn)
    .await?;
    Ok(())
}

/// Collects `{ field: { from, to } }` for an `updated` entry.
#[derive(Default)]
pub struct Changes(Map<String, Value>);

impl Changes {
    pub fn new() -> Self {
        Self::default()
    }

    /// Record a field change if the value actually differs.
    pub fn track<T: serde::Serialize + PartialEq>(&mut self, field: &str, from: &T, to: &T) {
        if from != to {
            self.0.insert(
                field.to_string(),
                serde_json::json!({ "from": from, "to": to }),
            );
        }
    }

    /// Record a change as `value` instead of `{ from, to }` (e.g. without its content).
    pub fn set(&mut self, field: &str, value: Value) {
        self.0.insert(field.to_string(), value);
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn into_payload(self) -> Value {
        serde_json::json!({ "changes": self.0 })
    }
}

#[derive(FromRow)]
struct Row {
    id: String,
    task_id: Option<String>,
    entity_type: String,
    entity_id: String,
    action: String,
    payload_json: String,
    created_at: String,
}

impl From<Row> for ActivityEntry {
    fn from(r: Row) -> Self {
        ActivityEntry {
            id: r.id,
            task_id: r.task_id,
            entity_type: r.entity_type,
            entity_id: r.entity_id,
            action: r.action,
            payload: serde_json::from_str(&r.payload_json).unwrap_or(Value::Null),
            created_at: r.created_at,
        }
    }
}

/// Newest first.
pub async fn list_for_task(
    conn: &mut SqliteConnection,
    task_id: &str,
    limit: i64,
) -> Result<Vec<ActivityEntry>> {
    let rows = sqlx::query_as::<_, Row>(
        "SELECT * FROM activity_log WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
    )
    .bind(task_id)
    .bind(limit)
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

pub async fn count(conn: &mut SqliteConnection) -> Result<i64> {
    Ok(sqlx::query_scalar("SELECT COUNT(*) FROM activity_log")
        .fetch_one(conn)
        .await?)
}
