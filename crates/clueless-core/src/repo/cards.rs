//! Which fields cards show: a default per board for the built-in fields (properties
//! use `board_properties.show_on_card`), and per-task overrides of any field that
//! apply on every board the task is on.

use std::collections::{BTreeMap, HashMap};

use serde_json::json;
use sqlx::SqliteConnection;

use crate::activity;
use crate::model::{CardField, CardFields};
use crate::repo::{boards, properties, tasks};
use crate::util::now_iso;
use crate::{CoreError, Result};

/// The board's card fields, or the default (all but the description).
pub async fn board_fields(conn: &mut SqliteConnection, board_id: &str) -> Result<CardFields> {
    let saved: Option<String> =
        sqlx::query_scalar("SELECT card_json FROM board_card_settings WHERE board_id = ?")
            .bind(board_id)
            .fetch_optional(&mut *conn)
            .await?;
    // Settings that no longer parse fall back to the default rather than break the board.
    Ok(saved
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default())
}

/// Show or hide a built-in field on the board's cards.
pub async fn set_board_field(
    conn: &mut SqliteConnection,
    board_id: &str,
    field: CardField,
    show: bool,
) -> Result<CardFields> {
    boards::get(conn, board_id).await?;
    let mut fields = board_fields(conn, board_id).await?;
    fields.set(field, show);
    sqlx::query(
        "INSERT INTO board_card_settings (board_id, card_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (board_id) DO UPDATE SET card_json = excluded.card_json, updated_at = excluded.updated_at",
    )
    .bind(board_id)
    .bind(serde_json::to_string(&fields)?)
    .bind(now_iso())
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "board",
        board_id,
        "card_field_set",
        json!({ "field": field.as_str(), "show": show }),
    )
    .await?;
    Ok(fields)
}

/// The task's card field overrides.
pub async fn task_fields(
    conn: &mut SqliteConnection,
    task_id: &str,
) -> Result<BTreeMap<String, bool>> {
    Ok(sqlx::query_as::<_, (String, bool)>(
        "SELECT field, show FROM task_card_fields WHERE task_id = ?",
    )
    .bind(task_id)
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .collect())
}

/// Card field overrides for several tasks (ids as a JSON array).
pub(crate) async fn fields_for_tasks(
    conn: &mut SqliteConnection,
    ids_json: &str,
) -> Result<HashMap<String, BTreeMap<String, bool>>> {
    let mut out: HashMap<String, BTreeMap<String, bool>> = HashMap::new();
    for (task_id, field, show) in sqlx::query_as::<_, (String, String, bool)>(
        "SELECT task_id, field, show FROM task_card_fields WHERE task_id IN (SELECT value FROM json_each(?))",
    )
    .bind(ids_json)
    .fetch_all(&mut *conn)
    .await?
    {
        out.entry(task_id).or_default().insert(field, show);
    }
    Ok(out)
}

/// Show or hide a field on the task's cards on every board; `None` follows the boards
/// again. The field is a built-in field or `property:<id>` of the library.
pub async fn set_task_field(
    conn: &mut SqliteConnection,
    task_id: &str,
    field: &str,
    show: Option<bool>,
) -> Result<BTreeMap<String, bool>> {
    tasks::get(conn, task_id).await?;
    let known = match field.strip_prefix("property:") {
        Some(id) => properties::get(conn, id).await.is_ok(),
        None => CardField::ALL.iter().any(|f| f.as_str() == field),
    };
    if !known {
        return Err(CoreError::invalid(
            "invalid_card_field",
            format!("Unknown card field \"{field}\""),
        ));
    }
    match show {
        Some(show) => {
            sqlx::query(
                "INSERT INTO task_card_fields (task_id, field, show, updated_at) VALUES (?, ?, ?, ?)
                 ON CONFLICT (task_id, field) DO UPDATE SET show = excluded.show, updated_at = excluded.updated_at",
            )
            .bind(task_id)
            .bind(field)
            .bind(show)
            .bind(now_iso())
            .execute(&mut *conn)
            .await?;
        }
        None => {
            sqlx::query("DELETE FROM task_card_fields WHERE task_id = ? AND field = ?")
                .bind(task_id)
                .bind(field)
                .execute(&mut *conn)
                .await?;
        }
    }
    activity::record(
        conn,
        Some(task_id),
        "task",
        task_id,
        "card_field_set",
        json!({ "field": field, "show": show }),
    )
    .await?;
    task_fields(conn, task_id).await
}
