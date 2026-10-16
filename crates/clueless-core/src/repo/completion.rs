//! Global, symmetric completion (docs/SPEC.md, "Completion").
//!
//! Completing a task moves its card to the top of the first "marks complete" column on
//! every other board that has one. Re-opening it moves cards that sit in a "marks
//! complete" column to the top of that board's first normal column. The origin board
//! (where the user dropped the card) is left alone: the user placed it there.

use serde_json::json;
use sqlx::SqliteConnection;

use crate::activity;
use crate::model::Task;
use crate::order::Placement;
use crate::repo::{board_tasks, columns, tasks};
use crate::util::now_iso;
use crate::Result;

pub async fn set_completed(
    conn: &mut SqliteConnection,
    task_id: &str,
    completed: bool,
    origin_board_id: Option<&str>,
) -> Result<Task> {
    let task = tasks::get(conn, task_id).await?;
    if task.completed_at.is_some() == completed {
        return Ok(task);
    }

    let now = now_iso();
    sqlx::query("UPDATE tasks SET completed_at = ?, updated_at = ? WHERE id = ?")
        .bind(completed.then_some(&now))
        .bind(&now)
        .bind(task_id)
        .execute(&mut *conn)
        .await?;
    let action = if completed { "completed" } else { "reopened" };
    activity::record(
        conn,
        Some(task_id),
        "task",
        task_id,
        action,
        json!({ "originBoardId": origin_board_id }),
    )
    .await?;

    for membership in board_tasks::memberships_for_task(conn, task_id).await? {
        if Some(membership.board_id.as_str()) == origin_board_id {
            continue;
        }
        let current = columns::get(conn, &membership.column_id).await?;
        let target = match (completed, current.marks_complete) {
            (true, false) => columns::first_complete(conn, &membership.board_id).await?,
            (false, true) => columns::first_normal(conn, &membership.board_id).await?,
            _ => None,
        };
        if let Some(target) = target {
            board_tasks::reposition(
                conn,
                task_id,
                &membership.board_id,
                &target.id,
                &Placement::Start,
                Some(action),
            )
            .await?;
        }
    }
    tasks::get(conn, task_id).await
}
