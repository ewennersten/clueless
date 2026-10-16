//! A task's membership on boards: per board it has its own column and position.

use serde_json::json;
use sqlx::SqliteConnection;

use crate::activity;
use crate::model::{BoardPlacement, Membership};
use crate::order::{self, Placement};
use crate::repo::{boards, columns, completion, siblings, tasks};
use crate::util::now_iso;
use crate::{CoreError, Result};

const CARDS_IN_COLUMN: &str =
    "SELECT task_id, position FROM board_tasks WHERE board_id = ? AND column_id = ? ORDER BY position";

/// The task's memberships, in board order.
pub async fn memberships_for_task(
    conn: &mut SqliteConnection,
    task_id: &str,
) -> Result<Vec<Membership>> {
    Ok(sqlx::query_as::<_, Membership>(
        "SELECT bt.* FROM board_tasks bt JOIN boards b ON b.id = bt.board_id
         WHERE bt.task_id = ? ORDER BY b.position",
    )
    .bind(task_id)
    .fetch_all(conn)
    .await?)
}

pub async fn get(conn: &mut SqliteConnection, board_id: &str, task_id: &str) -> Result<Membership> {
    sqlx::query_as::<_, Membership>("SELECT * FROM board_tasks WHERE board_id = ? AND task_id = ?")
        .bind(board_id)
        .bind(task_id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("board membership", format!("{board_id}/{task_id}")))
}

/// Put an existing task on a board.
///
/// A completed task goes to the board's first "marks complete" column when there is
/// one. Otherwise it goes to the requested column, or the board's first column.
/// Dropping an open task into a "marks complete" column completes it.
pub async fn add(
    conn: &mut SqliteConnection,
    task_id: &str,
    input: &BoardPlacement,
) -> Result<Membership> {
    let task = tasks::get(conn, task_id).await?;
    let board = boards::get(conn, &input.board_id).await?;
    if board.archived_at.is_some() {
        return Err(CoreError::invalid(
            "board_archived",
            "Cannot add tasks to an archived board",
        ));
    }
    let exists: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM board_tasks WHERE board_id = ? AND task_id = ?")
            .bind(&board.id)
            .bind(task_id)
            .fetch_optional(&mut *conn)
            .await?;
    if exists.is_some() {
        return Err(CoreError::invalid(
            "already_on_board",
            "The task is already on this board",
        ));
    }

    let completed = task.completed_at.is_some();
    let done_column = if completed {
        columns::first_complete(conn, &board.id).await?
    } else {
        None
    };
    let (column, placement) = match done_column {
        Some(column) => (column, Placement::Start),
        None => {
            let column = match &input.column_id {
                Some(column_id) => columns::get_on_board(conn, &board.id, column_id).await?,
                None => columns::first(conn, &board.id).await?.ok_or_else(|| {
                    CoreError::invalid("board_has_no_columns", "The board has no columns")
                })?,
            };
            (column, input.placement.clone())
        }
    };

    let cards = siblings(conn, CARDS_IN_COLUMN, &[&board.id, &column.id]).await?;
    let position = order::place(&cards, &placement, task_id)?;
    sqlx::query(
        "INSERT INTO board_tasks (board_id, task_id, column_id, position, added_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&board.id)
    .bind(task_id)
    .bind(&column.id)
    .bind(&position)
    .bind(now_iso())
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        Some(task_id),
        "task",
        task_id,
        "added_to_board",
        json!({ "boardId": board.id, "columnId": column.id }),
    )
    .await?;

    if column.marks_complete && !completed {
        completion::set_completed(conn, task_id, true, Some(&board.id)).await?;
    }
    get(conn, &board.id, task_id).await
}

/// Take a task off one board. It stays on its other boards and in All tasks.
pub async fn remove(conn: &mut SqliteConnection, task_id: &str, board_id: &str) -> Result<()> {
    let membership = get(conn, board_id, task_id).await?;
    sqlx::query("DELETE FROM board_tasks WHERE board_id = ? AND task_id = ?")
        .bind(board_id)
        .bind(task_id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        Some(task_id),
        "task",
        task_id,
        "removed_from_board",
        json!({ "boardId": board_id, "columnId": membership.column_id }),
    )
    .await
}

/// Move a card within a board (to another column and/or position), applying the
/// completion rules: into a "marks complete" column completes the task; out of one
/// into a normal column re-opens it.
pub async fn move_task(
    conn: &mut SqliteConnection,
    task_id: &str,
    board_id: &str,
    column_id: &str,
    placement: &Placement,
) -> Result<Membership> {
    let membership = get(conn, board_id, task_id).await?;
    let from = columns::get(conn, &membership.column_id).await?;
    let to = columns::get_on_board(conn, board_id, column_id).await?;
    let moved = reposition(conn, task_id, board_id, &to.id, placement, None).await?;

    let completed = tasks::get(conn, task_id).await?.completed_at.is_some();
    if to.marks_complete && !completed {
        completion::set_completed(conn, task_id, true, Some(board_id)).await?;
    } else if !to.marks_complete && from.marks_complete && completed {
        completion::set_completed(conn, task_id, false, Some(board_id)).await?;
    }
    Ok(moved)
}

/// Change a card's column and position without any completion side effects.
pub(crate) async fn reposition(
    conn: &mut SqliteConnection,
    task_id: &str,
    board_id: &str,
    column_id: &str,
    placement: &Placement,
    reason: Option<&str>,
) -> Result<Membership> {
    let before = get(conn, board_id, task_id).await?;
    let cards = siblings(conn, CARDS_IN_COLUMN, &[board_id, column_id]).await?;
    let position = order::place(&cards, placement, task_id)?;
    sqlx::query(
        "UPDATE board_tasks SET column_id = ?, position = ? WHERE board_id = ? AND task_id = ?",
    )
    .bind(column_id)
    .bind(&position)
    .bind(board_id)
    .bind(task_id)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        Some(task_id),
        "task",
        task_id,
        "moved",
        json!({
            "boardId": board_id,
            "fromColumnId": before.column_id,
            "toColumnId": column_id,
            "reason": reason,
        }),
    )
    .await?;
    get(conn, board_id, task_id).await
}
