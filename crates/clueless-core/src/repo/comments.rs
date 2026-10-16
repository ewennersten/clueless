use serde_json::json;
use sqlx::SqliteConnection;

use crate::activity;
use crate::model::Comment;
use crate::repo::{required, tasks};
use crate::util::{new_id, now_iso};
use crate::{CoreError, Result};

/// Oldest first.
pub async fn list(conn: &mut SqliteConnection, task_id: &str) -> Result<Vec<Comment>> {
    Ok(sqlx::query_as::<_, Comment>(
        "SELECT * FROM comments WHERE task_id = ? ORDER BY created_at, rowid",
    )
    .bind(task_id)
    .fetch_all(conn)
    .await?)
}

pub async fn get(conn: &mut SqliteConnection, id: &str) -> Result<Comment> {
    sqlx::query_as::<_, Comment>("SELECT * FROM comments WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("comment", id))
}

pub async fn add(conn: &mut SqliteConnection, task_id: &str, body_md: &str) -> Result<Comment> {
    tasks::get(conn, task_id).await?;
    let body = required(body_md, "comment_required", "Comment")?;
    let id = new_id();
    let now = now_iso();
    sqlx::query("INSERT INTO comments (id, task_id, body_md, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(task_id)
        .bind(&body)
        .bind(&now)
        .bind(&now)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        Some(task_id),
        "comment",
        &id,
        "added",
        json!({ "bodyMd": body }),
    )
    .await?;
    get(conn, &id).await
}

pub async fn update(conn: &mut SqliteConnection, id: &str, body_md: &str) -> Result<Comment> {
    let before = get(conn, id).await?;
    let body = required(body_md, "comment_required", "Comment")?;
    if body == before.body_md {
        return Ok(before);
    }
    sqlx::query("UPDATE comments SET body_md = ?, updated_at = ? WHERE id = ?")
        .bind(&body)
        .bind(now_iso())
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        Some(&before.task_id),
        "comment",
        id,
        "updated",
        json!({ "changes": { "bodyMd": { "from": before.body_md, "to": body } } }),
    )
    .await?;
    get(conn, id).await
}

pub async fn delete(conn: &mut SqliteConnection, id: &str) -> Result<()> {
    let comment = get(conn, id).await?;
    sqlx::query("DELETE FROM comments WHERE id = ?")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        Some(&comment.task_id),
        "comment",
        id,
        "deleted",
        json!({ "bodyMd": comment.body_md }),
    )
    .await
}
