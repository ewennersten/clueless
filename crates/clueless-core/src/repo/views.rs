use serde_json::json;
use sqlx::SqliteConnection;

use crate::activity;
use crate::model::{BoardView, ListSettings, PropertyType, Task};
use crate::repo::{boards, cards, columns, properties, tasks};
use crate::util::now_iso;
use crate::{CoreError, Result};

/// Built-in list fields (see [`ListSettings`]).
const FIELDS: [&str; 6] = ["title", "column", "due", "assignee", "completed", "boards"];
const GROUP_FIELDS: [&str; 3] = ["column", "assignee", "completed"];

/// A board ready to render: columns, chosen properties and its (non-trashed) cards
/// sorted by column, then position.
pub async fn board_view(conn: &mut SqliteConnection, board_id: &str) -> Result<BoardView> {
    let board = boards::get(conn, board_id).await?;
    let columns = columns::list(conn, board_id).await?;
    let properties = properties::list_for_board(conn, board_id).await?;
    let cards = sqlx::query_as::<_, Task>(
        "SELECT t.* FROM board_tasks bt
         JOIN tasks t ON t.id = bt.task_id
         JOIN board_columns c ON c.id = bt.column_id
         WHERE bt.board_id = ? AND t.deleted_at IS NULL
         ORDER BY c.position, bt.position",
    )
    .bind(board_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(BoardView {
        board,
        columns,
        properties,
        cards: tasks::summaries(conn, cards).await?,
        list_settings: list_settings(conn, board_id).await?,
        card_fields: cards::board_fields(conn, board_id).await?,
    })
}

/// The board's saved list settings, or the default (grouped by column).
pub async fn list_settings(conn: &mut SqliteConnection, board_id: &str) -> Result<ListSettings> {
    let saved: Option<String> =
        sqlx::query_scalar("SELECT list_json FROM board_view_settings WHERE board_id = ?")
            .bind(board_id)
            .fetch_optional(&mut *conn)
            .await?;
    // Settings that no longer parse fall back to the default rather than break the board.
    Ok(saved
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default())
}

/// Remove a field (a deleted property) from every board's saved list settings; a
/// board grouped by it goes back to grouping by column.
pub async fn drop_field(conn: &mut SqliteConnection, field: &str) -> Result<()> {
    let boards: Vec<String> = sqlx::query_scalar("SELECT board_id FROM board_view_settings")
        .fetch_all(&mut *conn)
        .await?;
    for board_id in boards {
        let mut settings = list_settings(conn, &board_id).await?;
        let before = settings.clone();
        settings.sort.retain(|s| s.field != field);
        settings.filters.retain(|f| f.field != field);
        settings.hidden.retain(|h| h != field);
        if settings.group_by.as_deref() == Some(field) {
            settings.group_by = ListSettings::default().group_by;
        }
        if settings != before {
            sqlx::query(
                "UPDATE board_view_settings SET list_json = ?, updated_at = ? WHERE board_id = ?",
            )
            .bind(serde_json::to_string(&settings)?)
            .bind(now_iso())
            .bind(&board_id)
            .execute(&mut *conn)
            .await?;
        }
    }
    Ok(())
}

/// Save the board's list settings. Every field must be a built-in field or a
/// property of the library; grouping needs a field with discrete values.
pub async fn set_list_settings(
    conn: &mut SqliteConnection,
    board_id: &str,
    settings: &ListSettings,
) -> Result<ListSettings> {
    boards::get(conn, board_id).await?;
    let library = properties::list(conn, true).await?;
    let check = |field: &str| -> Result<Option<PropertyType>> {
        if FIELDS.contains(&field) {
            return Ok(None);
        }
        field
            .strip_prefix("property:")
            .and_then(|id| library.iter().find(|p| p.id == id))
            .map(|p| Some(p.kind))
            .ok_or_else(|| {
                CoreError::invalid(
                    "invalid_list_field",
                    format!("Unknown list field \"{field}\""),
                )
            })
    };
    for field in settings
        .sort
        .iter()
        .map(|s| s.field.as_str())
        .chain(settings.filters.iter().map(|f| f.field.as_str()))
        .chain(settings.hidden.iter().map(String::as_str))
    {
        check(field)?;
    }
    if let Some(group) = &settings.group_by {
        let groupable = match check(group)? {
            None => GROUP_FIELDS.contains(&group.as_str()),
            Some(kind) => matches!(
                kind,
                PropertyType::Select | PropertyType::Person | PropertyType::Checkbox
            ),
        };
        if !groupable {
            return Err(CoreError::invalid(
                "invalid_list_group",
                format!("Can't group by \"{group}\""),
            ));
        }
    }

    let json = serde_json::to_string(settings)?;
    sqlx::query(
        "INSERT INTO board_view_settings (board_id, list_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (board_id) DO UPDATE SET list_json = excluded.list_json, updated_at = excluded.updated_at",
    )
    .bind(board_id)
    .bind(&json)
    .bind(now_iso())
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "board",
        board_id,
        "list_settings_updated",
        json!(settings),
    )
    .await?;
    Ok(settings.clone())
}
