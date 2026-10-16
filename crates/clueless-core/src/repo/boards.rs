use serde_json::json;
use sqlx::SqliteConnection;

use crate::activity::{self, Changes};
use crate::model::{Board, CreateBoardInput, CreateColumnInput, UpdateBoardInput};
use crate::order::{self, Placement};
use crate::repo::{columns, required, siblings};
use crate::util::{new_id, now_iso};
use crate::{CoreError, Result};

const SIBLINGS: &str = "SELECT id, position FROM boards ORDER BY position";

pub async fn list(conn: &mut SqliteConnection, include_archived: bool) -> Result<Vec<Board>> {
    let sql = if include_archived {
        "SELECT * FROM boards ORDER BY position"
    } else {
        "SELECT * FROM boards WHERE archived_at IS NULL ORDER BY position"
    };
    Ok(sqlx::query_as::<_, Board>(sql).fetch_all(conn).await?)
}

pub async fn get(conn: &mut SqliteConnection, id: &str) -> Result<Board> {
    sqlx::query_as::<_, Board>("SELECT * FROM boards WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("board", id))
}

pub async fn create(conn: &mut SqliteConnection, input: &CreateBoardInput) -> Result<Board> {
    let name = required(&input.name, "name_required", "Board name")?;
    let color_key = required(&input.color_key, "color_required", "Board color")?;
    let id = new_id();
    let position = order::place(&siblings(conn, SIBLINGS, &[]).await?, &input.placement, &id)?;
    let now = now_iso();
    sqlx::query(
        "INSERT INTO boards (id, name, color_key, position, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?)",
    )
    .bind(&id)
    .bind(&name)
    .bind(&color_key)
    .bind(&position)
    .bind(&now)
    .bind(&now)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "board",
        &id,
        "created",
        json!({ "name": name, "colorKey": color_key }),
    )
    .await?;

    for spec in &input.columns {
        columns::create(
            conn,
            &CreateColumnInput {
                board_id: id.clone(),
                name: spec.name.clone(),
                color_key: spec.color_key.clone(),
                marks_complete: spec.marks_complete,
                wip_limit: None,
                placement: Placement::End,
            },
        )
        .await?;
    }
    get(conn, &id).await
}

pub async fn update(
    conn: &mut SqliteConnection,
    id: &str,
    input: &UpdateBoardInput,
) -> Result<Board> {
    let before = get(conn, id).await?;
    let name = match &input.name {
        Some(name) => required(name, "name_required", "Board name")?,
        None => before.name.clone(),
    };
    let color_key = match &input.color_key {
        Some(color) => required(color, "color_required", "Board color")?,
        None => before.color_key.clone(),
    };
    let mut changes = Changes::new();
    changes.track("name", &before.name, &name);
    changes.track("colorKey", &before.color_key, &color_key);
    if changes.is_empty() {
        return Ok(before);
    }
    sqlx::query("UPDATE boards SET name = ?, color_key = ?, updated_at = ? WHERE id = ?")
        .bind(&name)
        .bind(&color_key)
        .bind(now_iso())
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(conn, None, "board", id, "updated", changes.into_payload()).await?;
    get(conn, id).await
}

pub async fn reorder(
    conn: &mut SqliteConnection,
    id: &str,
    placement: &Placement,
) -> Result<Board> {
    get(conn, id).await?;
    let position = order::place(&siblings(conn, SIBLINGS, &[]).await?, placement, id)?;
    sqlx::query("UPDATE boards SET position = ?, updated_at = ? WHERE id = ?")
        .bind(&position)
        .bind(now_iso())
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "board",
        id,
        "moved",
        json!({ "position": position }),
    )
    .await?;
    get(conn, id).await
}

/// Archiving hides a board; its tasks are untouched and stay reachable in All tasks.
pub async fn set_archived(conn: &mut SqliteConnection, id: &str, archived: bool) -> Result<Board> {
    let before = get(conn, id).await?;
    if before.archived_at.is_some() == archived {
        return Ok(before);
    }
    let now = now_iso();
    sqlx::query("UPDATE boards SET archived_at = ?, updated_at = ? WHERE id = ?")
        .bind(archived.then_some(&now))
        .bind(&now)
        .bind(id)
        .execute(&mut *conn)
        .await?;
    let action = if archived { "archived" } else { "unarchived" };
    activity::record(conn, None, "board", id, action, json!({})).await?;
    get(conn, id).await
}
