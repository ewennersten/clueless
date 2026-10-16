//! Nested checklists (docs/SPEC.md, "Checklist"):
//! - toggling an item sets all of its descendants to the same state;
//! - unchecking an item unchecks all of its ancestors;
//! - checking the last open child does not auto-check the parent.

use serde_json::json;
use sqlx::SqliteConnection;

use crate::activity;
use crate::model::ChecklistItem;
use crate::order::{self, Placement};
use crate::repo::{required, tasks};
use crate::util::{new_id, now_iso};
use crate::{CoreError, Result};

/// All items of a task, ordered by parent then position. The UI builds the tree.
pub async fn list(conn: &mut SqliteConnection, task_id: &str) -> Result<Vec<ChecklistItem>> {
    Ok(sqlx::query_as::<_, ChecklistItem>(
        "SELECT * FROM checklist_items WHERE task_id = ? ORDER BY parent_id IS NOT NULL, parent_id, position",
    )
    .bind(task_id)
    .fetch_all(conn)
    .await?)
}

pub async fn get(conn: &mut SqliteConnection, id: &str) -> Result<ChecklistItem> {
    sqlx::query_as::<_, ChecklistItem>("SELECT * FROM checklist_items WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("checklist item", id))
}

async fn siblings_of(
    conn: &mut SqliteConnection,
    task_id: &str,
    parent_id: Option<&str>,
) -> Result<Vec<(String, String)>> {
    Ok(sqlx::query_as::<_, (String, String)>(
        "SELECT id, position FROM checklist_items WHERE task_id = ? AND parent_id IS ? ORDER BY position",
    )
    .bind(task_id)
    .bind(parent_id)
    .fetch_all(conn)
    .await?)
}

/// Ids of all descendants of `id` (not including `id`).
async fn descendants(conn: &mut SqliteConnection, id: &str) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar(
        "WITH RECURSIVE sub(id) AS (
             SELECT id FROM checklist_items WHERE parent_id = ?
             UNION ALL
             SELECT c.id FROM checklist_items c JOIN sub ON c.parent_id = sub.id
         )
         SELECT id FROM sub",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}

/// Ids of all ancestors of `id`, nearest first.
async fn ancestors(conn: &mut SqliteConnection, id: &str) -> Result<Vec<String>> {
    Ok(sqlx::query_scalar(
        "WITH RECURSIVE up(id, parent_id, depth) AS (
             SELECT id, parent_id, 0 FROM checklist_items WHERE id = ?
             UNION ALL
             SELECT c.id, c.parent_id, up.depth + 1 FROM checklist_items c JOIN up ON c.id = up.parent_id
         )
         SELECT id FROM up WHERE depth > 0 ORDER BY depth",
    )
    .bind(id)
    .fetch_all(conn)
    .await?)
}

async fn set_done(conn: &mut SqliteConnection, ids: &[String], done: bool) -> Result<Vec<String>> {
    let mut changed = Vec::new();
    let now = now_iso();
    for id in ids {
        let result = sqlx::query(
            "UPDATE checklist_items SET done = ?, updated_at = ? WHERE id = ? AND done != ?",
        )
        .bind(done)
        .bind(&now)
        .bind(id)
        .bind(done)
        .execute(&mut *conn)
        .await?;
        if result.rows_affected() > 0 {
            changed.push(id.clone());
        }
    }
    Ok(changed)
}

pub async fn add(
    conn: &mut SqliteConnection,
    task_id: &str,
    parent_id: Option<&str>,
    text: &str,
    placement: &Placement,
) -> Result<ChecklistItem> {
    tasks::get(conn, task_id).await?;
    if let Some(parent) = parent_id {
        if get(conn, parent).await?.task_id != task_id {
            return Err(CoreError::invalid(
                "invalid_parent",
                "The parent item belongs to another task",
            ));
        }
    }
    let text = required(text, "text_required", "Checklist item")?;
    let id = new_id();
    let position = order::place(
        &siblings_of(conn, task_id, parent_id).await?,
        placement,
        &id,
    )?;
    let now = now_iso();
    sqlx::query(
        "INSERT INTO checklist_items (id, task_id, parent_id, text, done, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?)",
    )
    .bind(&id)
    .bind(task_id)
    .bind(parent_id)
    .bind(&text)
    .bind(&position)
    .bind(&now)
    .bind(&now)
    .execute(&mut *conn)
    .await?;
    // A new open child means its ancestors are no longer complete.
    let up = ancestors(conn, &id).await?;
    let reopened = set_done(conn, &up, false).await?;
    activity::record(
        conn,
        Some(task_id),
        "checklist_item",
        &id,
        "added",
        json!({ "text": text, "parentId": parent_id, "reopenedAncestors": reopened }),
    )
    .await?;
    get(conn, &id).await
}

pub async fn update_text(
    conn: &mut SqliteConnection,
    id: &str,
    text: &str,
) -> Result<ChecklistItem> {
    let before = get(conn, id).await?;
    let text = required(text, "text_required", "Checklist item")?;
    if text == before.text {
        return Ok(before);
    }
    sqlx::query("UPDATE checklist_items SET text = ?, updated_at = ? WHERE id = ?")
        .bind(&text)
        .bind(now_iso())
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        Some(&before.task_id),
        "checklist_item",
        id,
        "updated",
        json!({ "changes": { "text": { "from": before.text, "to": text } } }),
    )
    .await?;
    get(conn, id).await
}

/// Check or uncheck an item with the cascade rules. Returns the task's whole list.
pub async fn toggle(
    conn: &mut SqliteConnection,
    id: &str,
    done: bool,
) -> Result<Vec<ChecklistItem>> {
    let item = get(conn, id).await?;
    let mut affected = vec![id.to_string()];
    affected.extend(descendants(conn, id).await?);
    let mut changed = set_done(conn, &affected, done).await?;
    if !done {
        let up = ancestors(conn, id).await?;
        changed.extend(set_done(conn, &up, false).await?);
    }
    activity::record(
        conn,
        Some(&item.task_id),
        "checklist_item",
        id,
        if done { "checked" } else { "unchecked" },
        json!({ "changedItemIds": changed }),
    )
    .await?;
    list(conn, &item.task_id).await
}

/// Reorder and/or re-parent an item (with its subtree).
pub async fn move_item(
    conn: &mut SqliteConnection,
    id: &str,
    new_parent_id: Option<&str>,
    placement: &Placement,
) -> Result<ChecklistItem> {
    let item = get(conn, id).await?;
    if let Some(parent) = new_parent_id {
        if parent == id || descendants(conn, id).await?.iter().any(|d| d == parent) {
            return Err(CoreError::invalid(
                "invalid_parent",
                "An item cannot move under itself",
            ));
        }
        if get(conn, parent).await?.task_id != item.task_id {
            return Err(CoreError::invalid(
                "invalid_parent",
                "The parent item belongs to another task",
            ));
        }
    }
    let position = order::place(
        &siblings_of(conn, &item.task_id, new_parent_id).await?,
        placement,
        id,
    )?;
    sqlx::query(
        "UPDATE checklist_items SET parent_id = ?, position = ?, updated_at = ? WHERE id = ?",
    )
    .bind(new_parent_id)
    .bind(&position)
    .bind(now_iso())
    .bind(id)
    .execute(&mut *conn)
    .await?;
    // An open item under a done parent re-opens the parent chain.
    let mut reopened = Vec::new();
    if !item.done || descendants_open(conn, id).await? {
        let up = ancestors(conn, id).await?;
        reopened = set_done(conn, &up, false).await?;
    }
    activity::record(
        conn,
        Some(&item.task_id),
        "checklist_item",
        id,
        "moved",
        json!({ "fromParentId": item.parent_id, "toParentId": new_parent_id, "reopenedAncestors": reopened }),
    )
    .await?;
    get(conn, id).await
}

async fn descendants_open(conn: &mut SqliteConnection, id: &str) -> Result<bool> {
    for d in descendants(conn, id).await? {
        if !get(conn, &d).await?.done {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Delete an item and its subtree.
pub async fn delete(conn: &mut SqliteConnection, id: &str) -> Result<()> {
    let item = get(conn, id).await?;
    let removed = descendants(conn, id).await?.len() + 1;
    sqlx::query("DELETE FROM checklist_items WHERE id = ?")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        Some(&item.task_id),
        "checklist_item",
        id,
        "deleted",
        json!({ "text": item.text, "removedCount": removed }),
    )
    .await
}
