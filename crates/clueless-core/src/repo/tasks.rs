use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::{json, Value};
use sqlx::SqliteConnection;

use crate::activity::{self, Changes};
use crate::model::{
    ChecklistItem, CreateTaskInput, Membership, Task, TaskDetail, TaskFilter, TaskSummary,
    UpdateTaskInput,
};
use crate::repo::{board_tasks, cards, checklist, comments, people, properties, required};
use crate::util::{new_id, now_iso};
use crate::{CoreError, Result};

pub async fn get(conn: &mut SqliteConnection, id: &str) -> Result<Task> {
    sqlx::query_as::<_, Task>("SELECT * FROM tasks WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("task", id))
}

/// A due value is a date (`YYYY-MM-DD`) or, with `has_time`, an RFC 3339 date-time.
pub(crate) fn validate_due(due_at: Option<&str>, has_time: bool) -> Result<()> {
    let Some(due) = due_at else { return Ok(()) };
    let ok = if has_time {
        chrono::DateTime::parse_from_rfc3339(due).is_ok()
    } else {
        chrono::NaiveDate::parse_from_str(due, "%Y-%m-%d").is_ok()
    };
    if ok {
        Ok(())
    } else {
        Err(CoreError::invalid(
            "invalid_due",
            format!(
                "invalid due {}: {due}",
                if has_time { "date-time" } else { "date" }
            ),
        ))
    }
}

pub async fn create(conn: &mut SqliteConnection, input: &CreateTaskInput) -> Result<Task> {
    let title = required(&input.title, "title_required", "Task title")?;
    if let Some(person) = &input.assignee_person_id {
        people::get(conn, person).await?;
    }
    validate_due(input.due_at.as_deref(), input.due_has_time)?;
    let source = input.source.clone().unwrap_or_default();

    let id = new_id();
    let now = now_iso();
    sqlx::query(
        "INSERT INTO tasks (id, title, description_md, assignee_person_id, due_at, due_has_time,
                            completed_at, source_meeting_id, source_quote, source_start_ms,
                            source_end_ms, deleted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?)",
    )
    .bind(&id)
    .bind(&title)
    .bind(input.description_md.as_deref().unwrap_or(""))
    .bind(&input.assignee_person_id)
    .bind(&input.due_at)
    .bind(input.due_has_time)
    .bind(&source.meeting_id)
    .bind(&source.quote)
    .bind(source.start_ms)
    .bind(source.end_ms)
    .bind(&now)
    .bind(&now)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        Some(&id),
        "task",
        &id,
        "created",
        json!({ "title": title }),
    )
    .await?;

    for placement in &input.boards {
        board_tasks::add(conn, &id, placement).await?;
        properties::apply_defaults(conn, &id, &placement.board_id).await?;
    }
    get(conn, &id).await
}

pub async fn update(
    conn: &mut SqliteConnection,
    id: &str,
    input: &UpdateTaskInput,
) -> Result<Task> {
    let before = get(conn, id).await?;
    let title = match &input.title {
        Some(title) => required(title, "title_required", "Task title")?,
        None => before.title.clone(),
    };
    let description_md = input
        .description_md
        .clone()
        .unwrap_or_else(|| before.description_md.clone());
    let assignee = input
        .assignee_person_id
        .clone()
        .unwrap_or_else(|| before.assignee_person_id.clone());
    if let (Some(person), Some(Some(_))) = (&assignee, &input.assignee_person_id) {
        people::get(conn, person).await?;
    }
    let due_at = input
        .due_at
        .clone()
        .unwrap_or_else(|| before.due_at.clone());
    let due_has_time = if due_at.is_none() {
        false
    } else {
        input.due_has_time.unwrap_or(before.due_has_time)
    };
    validate_due(due_at.as_deref(), due_has_time)?;

    let mut changes = Changes::new();
    changes.track("title", &before.title, &title);
    changes.track("descriptionMd", &before.description_md, &description_md);
    changes.track("assigneePersonId", &before.assignee_person_id, &assignee);
    changes.track("dueAt", &before.due_at, &due_at);
    changes.track("dueHasTime", &before.due_has_time, &due_has_time);
    if changes.is_empty() {
        return Ok(before);
    }
    sqlx::query(
        "UPDATE tasks SET title = ?, description_md = ?, assignee_person_id = ?, due_at = ?,
                          due_has_time = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&title)
    .bind(&description_md)
    .bind(&assignee)
    .bind(&due_at)
    .bind(due_has_time)
    .bind(now_iso())
    .bind(id)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        Some(id),
        "task",
        id,
        "updated",
        changes.into_payload(),
    )
    .await?;
    get(conn, id).await
}

// The trash. A task with `deleted_at` set is hidden from boards, lists, search and
// counts but keeps everything (placements, values, comments) so a restore puts it back
// where it was. Only deleting for good removes rows. Every function takes a batch and
// runs inside the caller's transaction: an unknown id fails the whole batch.

/// The distinct tasks for `ids`, in order. An unknown id is `not_found`.
async fn load_all(conn: &mut SqliteConnection, ids: &[String]) -> Result<Vec<Task>> {
    let mut seen = HashSet::new();
    let mut tasks = Vec::new();
    for id in ids {
        if seen.insert(id) {
            tasks.push(get(conn, id).await?);
        }
    }
    Ok(tasks)
}

/// Move tasks to the trash. Tasks already in the trash are left as they are.
pub async fn trash(conn: &mut SqliteConnection, ids: &[String]) -> Result<Vec<Task>> {
    set_deleted(conn, ids, true).await
}

/// Take tasks out of the trash. Tasks not in the trash are left as they are.
pub async fn restore(conn: &mut SqliteConnection, ids: &[String]) -> Result<Vec<Task>> {
    set_deleted(conn, ids, false).await
}

async fn set_deleted(
    conn: &mut SqliteConnection,
    ids: &[String],
    trashed: bool,
) -> Result<Vec<Task>> {
    let now = now_iso();
    for task in load_all(conn, ids).await? {
        if task.deleted_at.is_some() == trashed {
            continue;
        }
        sqlx::query("UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ?")
            .bind(trashed.then_some(&now))
            .bind(&now)
            .bind(&task.id)
            .execute(&mut *conn)
            .await?;
        let action = if trashed { "trashed" } else { "restored" };
        activity::record(conn, Some(&task.id), "task", &task.id, action, json!({})).await?;
    }
    load_all(conn, ids).await
}

/// Delete trashed tasks for good: the cascades remove placements, values, checklist,
/// comments and card fields, the FTS trigger removes the search row, and a suggestion
/// that created the task keeps its row. The task's activity rows are purged, leaving one
/// bare "deleted" entry. A task not in the trash fails the batch.
pub async fn delete_forever(conn: &mut SqliteConnection, ids: &[String]) -> Result<()> {
    let tasks = load_all(conn, ids).await?;
    if let Some(task) = tasks.iter().find(|t| t.deleted_at.is_none()) {
        return Err(CoreError::invalid(
            "not_in_trash",
            format!("task {} is not in the trash", task.id),
        ));
    }
    for task in tasks {
        // The task's history holds titles, comments and edits, so it goes with the task;
        // only a bare "deleted" row stays (like `meetings::delete`).
        sqlx::query("DELETE FROM activity_log WHERE task_id = ?1 OR (entity_type = 'task' AND entity_id = ?1)")
            .bind(&task.id)
            .execute(&mut *conn)
            .await?;
        sqlx::query("DELETE FROM tasks WHERE id = ?")
            .bind(&task.id)
            .execute(&mut *conn)
            .await?;
        activity::record(conn, None, "task", &task.id, "deleted", json!({})).await?;
    }
    Ok(())
}

/// The trashed tasks, most recently trashed first.
pub async fn trash_list(conn: &mut SqliteConnection) -> Result<Vec<TaskSummary>> {
    let tasks = sqlx::query_as::<_, Task>(
        "SELECT * FROM tasks WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, rowid DESC",
    )
    .fetch_all(&mut *conn)
    .await?;
    summaries(conn, tasks).await
}

pub async fn trash_empty(conn: &mut SqliteConnection) -> Result<()> {
    let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM tasks WHERE deleted_at IS NOT NULL")
        .fetch_all(&mut *conn)
        .await?;
    delete_forever(conn, &ids).await
}

/// Every task matching the filter (trashed ones never), newest first. With no filter
/// this is "All tasks", including tasks that are on no board.
pub async fn list(conn: &mut SqliteConnection, filter: &TaskFilter) -> Result<Vec<TaskSummary>> {
    let mut sql = String::from("SELECT t.* FROM tasks t WHERE t.deleted_at IS NULL");
    if !filter.include_completed.unwrap_or(true) {
        sql.push_str(" AND t.completed_at IS NULL");
    }
    if filter.board_id.is_some() {
        sql.push_str(" AND EXISTS (SELECT 1 FROM board_tasks bt WHERE bt.task_id = t.id AND bt.board_id = ?)");
    }
    if filter.assignee_person_id.is_some() {
        sql.push_str(" AND t.assignee_person_id = ?");
    }
    if filter.without_board.unwrap_or(false) {
        sql.push_str(" AND NOT EXISTS (SELECT 1 FROM board_tasks bt WHERE bt.task_id = t.id)");
    }
    sql.push_str(" ORDER BY t.created_at DESC, t.rowid DESC");

    let mut query = sqlx::query_as::<_, Task>(&sql);
    if let Some(board) = &filter.board_id {
        query = query.bind(board);
    }
    if let Some(person) = &filter.assignee_person_id {
        query = query.bind(person);
    }
    let tasks = query.fetch_all(&mut *conn).await?;
    summaries(conn, tasks).await
}

/// Attach memberships, property values and checklist counts to tasks, in bulk.
pub async fn summaries(conn: &mut SqliteConnection, tasks: Vec<Task>) -> Result<Vec<TaskSummary>> {
    if tasks.is_empty() {
        return Ok(Vec::new());
    }
    let ids = serde_json::to_string(&tasks.iter().map(|t| &t.id).collect::<Vec<_>>())?;

    let mut memberships: HashMap<String, Vec<Membership>> = HashMap::new();
    for m in sqlx::query_as::<_, Membership>(
        "SELECT bt.* FROM board_tasks bt JOIN boards b ON b.id = bt.board_id
         WHERE bt.task_id IN (SELECT value FROM json_each(?))
         ORDER BY b.position",
    )
    .bind(&ids)
    .fetch_all(&mut *conn)
    .await?
    {
        memberships.entry(m.task_id.clone()).or_default().push(m);
    }

    let mut values: HashMap<String, BTreeMap<String, Value>> = HashMap::new();
    for (task_id, property_id, value_json) in sqlx::query_as::<_, (String, String, String)>(
        "SELECT task_id, property_id, value_json FROM task_property_values
         WHERE task_id IN (SELECT value FROM json_each(?))",
    )
    .bind(&ids)
    .fetch_all(&mut *conn)
    .await?
    {
        values
            .entry(task_id)
            .or_default()
            .insert(property_id, serde_json::from_str(&value_json)?);
    }

    let mut counts: HashMap<String, (i64, i64)> = HashMap::new();
    for (task_id, total, done) in sqlx::query_as::<_, (String, i64, i64)>(
        "SELECT task_id, COUNT(*), SUM(done) FROM checklist_items
         WHERE task_id IN (SELECT value FROM json_each(?)) GROUP BY task_id",
    )
    .bind(&ids)
    .fetch_all(&mut *conn)
    .await?
    {
        counts.insert(task_id, (total, done));
    }

    let mut items: HashMap<String, Vec<ChecklistItem>> = HashMap::new();
    for item in sqlx::query_as::<_, ChecklistItem>(
        "SELECT * FROM checklist_items WHERE task_id IN (SELECT value FROM json_each(?))
         ORDER BY parent_id IS NOT NULL, parent_id, position",
    )
    .bind(&ids)
    .fetch_all(&mut *conn)
    .await?
    {
        items.entry(item.task_id.clone()).or_default().push(item);
    }

    let mut card_fields = cards::fields_for_tasks(conn, &ids).await?;

    Ok(tasks
        .into_iter()
        .map(|task| {
            let (checklist_total, checklist_done) = counts.get(&task.id).copied().unwrap_or((0, 0));
            TaskSummary {
                memberships: memberships.remove(&task.id).unwrap_or_default(),
                values: values.remove(&task.id).unwrap_or_default(),
                checklist_total,
                checklist_done,
                checklist: items.remove(&task.id).unwrap_or_default(),
                card_fields: card_fields.remove(&task.id).unwrap_or_default(),
                task,
            }
        })
        .collect())
}

pub async fn detail(conn: &mut SqliteConnection, id: &str) -> Result<TaskDetail> {
    let task = get(conn, id).await?;
    Ok(TaskDetail {
        memberships: board_tasks::memberships_for_task(conn, id).await?,
        values: properties::values_for_task(conn, id).await?,
        checklist: checklist::list(conn, id).await?,
        comments: comments::list(conn, id).await?,
        card_fields: cards::task_fields(conn, id).await?,
        task,
    })
}
