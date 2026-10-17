use serde_json::json;
use sqlx::SqliteConnection;

use crate::activity::{self, Changes};
use crate::model::{Column, CreateColumnInput, UpdateColumnInput};
use crate::order::{self, Placement};
use crate::repo::{board_tasks, boards, optional_color, required, siblings};
use crate::util::{new_id, now_iso};
use crate::{CoreError, Result};

const SIBLINGS: &str =
    "SELECT id, position FROM board_columns WHERE board_id = ? ORDER BY position";

pub async fn list(conn: &mut SqliteConnection, board_id: &str) -> Result<Vec<Column>> {
    Ok(sqlx::query_as::<_, Column>(
        "SELECT * FROM board_columns WHERE board_id = ? ORDER BY position",
    )
    .bind(board_id)
    .fetch_all(conn)
    .await?)
}

pub async fn get(conn: &mut SqliteConnection, id: &str) -> Result<Column> {
    sqlx::query_as::<_, Column>("SELECT * FROM board_columns WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("column", id))
}

/// A column that must belong to `board_id`.
pub async fn get_on_board(conn: &mut SqliteConnection, board_id: &str, id: &str) -> Result<Column> {
    let column = get(conn, id).await?;
    if column.board_id != board_id {
        return Err(CoreError::invalid(
            "column_not_on_board",
            format!("column {id} is not on board {board_id}"),
        ));
    }
    Ok(column)
}

pub async fn first(conn: &mut SqliteConnection, board_id: &str) -> Result<Option<Column>> {
    first_where(conn, board_id, "1 = 1").await
}

/// The first column flagged "marks complete" on a board.
pub async fn first_complete(conn: &mut SqliteConnection, board_id: &str) -> Result<Option<Column>> {
    first_where(conn, board_id, "marks_complete = 1").await
}

/// The first column not flagged "marks complete" on a board.
pub async fn first_normal(conn: &mut SqliteConnection, board_id: &str) -> Result<Option<Column>> {
    first_where(conn, board_id, "marks_complete = 0").await
}

async fn first_where(
    conn: &mut SqliteConnection,
    board_id: &str,
    condition: &str,
) -> Result<Option<Column>> {
    let sql = format!(
        "SELECT * FROM board_columns WHERE board_id = ? AND {condition} ORDER BY position LIMIT 1"
    );
    Ok(sqlx::query_as::<_, Column>(&sql)
        .bind(board_id)
        .fetch_optional(conn)
        .await?)
}

fn check_wip_limit(limit: Option<i64>) -> Result<()> {
    match limit {
        Some(n) if n <= 0 => Err(CoreError::invalid(
            "invalid_wip_limit",
            "WIP limit must be positive",
        )),
        _ => Ok(()),
    }
}

pub async fn create(conn: &mut SqliteConnection, input: &CreateColumnInput) -> Result<Column> {
    boards::get(conn, &input.board_id).await?;
    let name = required(&input.name, "name_required", "Column name")?;
    check_wip_limit(input.wip_limit)?;
    let color_key = optional_color(&input.color_key, "Column color")?;
    let id = new_id();
    let position = order::place(
        &siblings(conn, SIBLINGS, &[&input.board_id]).await?,
        &input.placement,
        &id,
    )?;
    let now = now_iso();
    sqlx::query(
        "INSERT INTO board_columns
            (id, board_id, name, color_key, position, marks_complete, wip_limit, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&input.board_id)
    .bind(&name)
    .bind(&color_key)
    .bind(&position)
    .bind(input.marks_complete)
    .bind(input.wip_limit)
    .bind(&now)
    .bind(&now)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "column",
        &id,
        "created",
        json!({ "boardId": input.board_id, "name": name, "marksComplete": input.marks_complete }),
    )
    .await?;
    get(conn, &id).await
}

/// Toggling "marks complete" never changes the completion state of tasks already in
/// the column (see SPEC).
pub async fn update(
    conn: &mut SqliteConnection,
    id: &str,
    input: &UpdateColumnInput,
) -> Result<Column> {
    let before = get(conn, id).await?;
    let name = match &input.name {
        Some(name) => required(name, "name_required", "Column name")?,
        None => before.name.clone(),
    };
    let color_key = match &input.color_key {
        Some(key) => optional_color(key, "Column color")?,
        None => before.color_key.clone(),
    };
    let marks_complete = input.marks_complete.unwrap_or(before.marks_complete);
    let wip_limit = input.wip_limit.unwrap_or(before.wip_limit);
    check_wip_limit(wip_limit)?;

    let mut changes = Changes::new();
    changes.track("name", &before.name, &name);
    changes.track("colorKey", &before.color_key, &color_key);
    changes.track("marksComplete", &before.marks_complete, &marks_complete);
    changes.track("wipLimit", &before.wip_limit, &wip_limit);
    if changes.is_empty() {
        return Ok(before);
    }
    sqlx::query(
        "UPDATE board_columns SET name = ?, color_key = ?, marks_complete = ?, wip_limit = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&name)
    .bind(&color_key)
    .bind(marks_complete)
    .bind(wip_limit)
    .bind(now_iso())
    .bind(id)
    .execute(&mut *conn)
    .await?;
    activity::record(conn, None, "column", id, "updated", changes.into_payload()).await?;
    get(conn, id).await
}

pub async fn reorder(
    conn: &mut SqliteConnection,
    id: &str,
    placement: &Placement,
) -> Result<Column> {
    let column = get(conn, id).await?;
    let position = order::place(
        &siblings(conn, SIBLINGS, &[&column.board_id]).await?,
        placement,
        id,
    )?;
    sqlx::query("UPDATE board_columns SET position = ?, updated_at = ? WHERE id = ?")
        .bind(&position)
        .bind(now_iso())
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "column",
        id,
        "moved",
        json!({ "position": position }),
    )
    .await?;
    get(conn, id).await
}

/// Delete a column. A non-empty column needs a target column on the same board; its
/// cards move there (applying the usual completion rules).
pub async fn delete(
    conn: &mut SqliteConnection,
    id: &str,
    move_cards_to: Option<&str>,
) -> Result<()> {
    let column = get(conn, id).await?;
    let cards: Vec<String> =
        sqlx::query_scalar("SELECT task_id FROM board_tasks WHERE column_id = ? ORDER BY position")
            .bind(id)
            .fetch_all(&mut *conn)
            .await?;

    if !cards.is_empty() {
        let target = move_cards_to.ok_or_else(|| {
            CoreError::invalid(
                "column_not_empty",
                "Choose where the column's cards should go",
            )
        })?;
        if target == id {
            return Err(CoreError::invalid(
                "invalid_target_column",
                "Cards cannot move to the column being deleted",
            ));
        }
        get_on_board(conn, &column.board_id, target).await?;
        for task_id in &cards {
            board_tasks::move_task(conn, task_id, &column.board_id, target, &Placement::End)
                .await?;
        }
    }

    sqlx::query("DELETE FROM board_columns WHERE id = ?")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "column",
        id,
        "deleted",
        json!({ "boardId": column.board_id, "name": column.name, "movedCardsTo": move_cards_to, "cardCount": cards.len() }),
    )
    .await?;
    Ok(())
}
