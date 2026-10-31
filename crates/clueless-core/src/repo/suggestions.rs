//! Decisions, open questions and task suggestions found by a meeting analysis.

use serde_json::json;
use sqlx::query::Query;
use sqlx::sqlite::{SqliteArguments, SqliteRow};
use sqlx::{Row, Sqlite, SqliteConnection};

use crate::activity::{self, Changes};
use crate::extract::normalize;
use crate::model::{
    Analysis, BoardPlacement, MeetingItem, NewItem, NewSuggestion, Quote, QuoteSource, Suggestion,
    SuggestionStatus, TaskDetail, TaskSource, UpdateSuggestionInput,
};
use crate::order::Placement;
use crate::repo::{boards, meetings, people, required, tasks};
use crate::util::{new_id, now_iso};
use crate::{CoreError, Result};

type Q<'q> = Query<'q, Sqlite, SqliteArguments<'q>>;

fn quote_from_row(row: &SqliteRow) -> Result<Quote> {
    Ok(Quote {
        text: row.try_get("quote_text")?,
        source: row.try_get("quote_source")?,
        segment_id: row.try_get("quote_segment_id")?,
        speaker_id: row.try_get("quote_speaker_id")?,
        start_ms: row.try_get("quote_start_ms")?,
        end_ms: row.try_get("quote_end_ms")?,
        note_line: row.try_get("quote_note_line")?,
    })
}

fn bind_quote<'q>(query: Q<'q>, quote: &'q Quote) -> Q<'q> {
    query
        .bind(&quote.text)
        .bind(quote.source)
        .bind(&quote.segment_id)
        .bind(&quote.speaker_id)
        .bind(quote.start_ms)
        .bind(quote.end_ms)
        .bind(quote.note_line)
}

fn suggestion_from_row(row: &SqliteRow) -> Result<Suggestion> {
    Ok(Suggestion {
        id: row.try_get("id")?,
        meeting_id: row.try_get("meeting_id")?,
        title: row.try_get("title")?,
        description_md: row.try_get("description_md")?,
        assignee_person_id: row.try_get("assignee_person_id")?,
        assignee_speaker_id: row.try_get("assignee_speaker_id")?,
        due_at: row.try_get("due_at")?,
        board_id: row.try_get("board_id")?,
        quote: quote_from_row(row)?,
        status: row.try_get("status")?,
        task_id: row.try_get("task_id")?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

pub async fn get(conn: &mut SqliteConnection, id: &str) -> Result<Suggestion> {
    let row = sqlx::query("SELECT * FROM suggestions WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("suggestion", id))?;
    suggestion_from_row(&row)
}

async fn get_pending(conn: &mut SqliteConnection, id: &str) -> Result<Suggestion> {
    let suggestion = get(conn, id).await?;
    if suggestion.status != SuggestionStatus::Pending {
        return Err(CoreError::invalid(
            "suggestion_not_pending",
            "The suggestion has already been accepted or dismissed",
        ));
    }
    Ok(suggestion)
}

/// Decisions and open questions of a meeting, in order.
pub async fn items_for_meeting(
    conn: &mut SqliteConnection,
    meeting_id: &str,
) -> Result<Vec<MeetingItem>> {
    let rows = sqlx::query("SELECT * FROM meeting_items WHERE meeting_id = ? ORDER BY position")
        .bind(meeting_id)
        .fetch_all(conn)
        .await?;
    rows.iter()
        .map(|row| {
            Ok(MeetingItem {
                id: row.try_get("id")?,
                meeting_id: row.try_get("meeting_id")?,
                kind: row.try_get("kind")?,
                text: row.try_get("text")?,
                quote: quote_from_row(row)?,
                position: row.try_get("position")?,
            })
        })
        .collect()
}

pub async fn pending_count(conn: &mut SqliteConnection, meeting_id: &str) -> Result<i64> {
    Ok(sqlx::query_scalar(
        "SELECT COUNT(*) FROM suggestions WHERE meeting_id = ? AND status = 'pending'",
    )
    .bind(meeting_id)
    .fetch_one(conn)
    .await?)
}

/// Pending suggestions, newest meeting first, then by quote time (notes quotes last).
pub async fn list(
    conn: &mut SqliteConnection,
    meeting_id: Option<&str>,
) -> Result<Vec<Suggestion>> {
    let rows = sqlx::query(
        "SELECT s.* FROM suggestions s JOIN meetings m ON m.id = s.meeting_id
         WHERE s.status = 'pending' AND (?1 IS NULL OR s.meeting_id = ?1)
         ORDER BY m.started_at DESC, m.rowid DESC,
                  s.quote_start_ms IS NULL, s.quote_start_ms, s.rowid",
    )
    .bind(meeting_id)
    .fetch_all(conn)
    .await?;
    rows.iter().map(suggestion_from_row).collect()
}

pub async fn inbox_count(conn: &mut SqliteConnection) -> Result<i64> {
    Ok(
        sqlx::query_scalar("SELECT COUNT(*) FROM suggestions WHERE status = 'pending'")
            .fetch_one(conn)
            .await?,
    )
}

async fn insert_item(
    conn: &mut SqliteConnection,
    meeting_id: &str,
    item: &NewItem,
    position: i64,
) -> Result<()> {
    bind_quote(
        sqlx::query(
            "INSERT INTO meeting_items (id, meeting_id, kind, text, position, quote_text,
                 quote_source, quote_segment_id, quote_speaker_id, quote_start_ms,
                 quote_end_ms, quote_note_line)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(new_id())
        .bind(meeting_id)
        .bind(item.kind)
        .bind(&item.text)
        .bind(position),
        &item.quote,
    )
    .execute(conn)
    .await?;
    Ok(())
}

async fn insert_suggestion(
    conn: &mut SqliteConnection,
    meeting_id: &str,
    new: &NewSuggestion,
    title: &str,
    now: &str,
) -> Result<()> {
    bind_quote(
        sqlx::query(
            "INSERT INTO suggestions (id, meeting_id, title, description_md, assignee_person_id,
                 assignee_speaker_id, due_at, board_id, created_at, updated_at, quote_text,
                 quote_source, quote_segment_id, quote_speaker_id, quote_start_ms,
                 quote_end_ms, quote_note_line)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(new_id())
        .bind(meeting_id)
        .bind(title)
        .bind(&new.description_md)
        .bind(&new.assignee_person_id)
        .bind(&new.assignee_speaker_id)
        .bind(&new.due_at)
        .bind(&new.board_id)
        .bind(now)
        .bind(now),
        &new.quote,
    )
    .execute(conn)
    .await?;
    Ok(())
}

/// One normalized quote contains the other as whole words, from the same source.
fn overlaps(handled: &[(String, QuoteSource)], quote: &Quote) -> bool {
    let new = format!(" {} ", normalize(&quote.text));
    new.trim() != ""
        && handled.iter().any(|(old, source)| {
            let old = format!(" {old} ");
            *source == quote.source
                && old.trim() != ""
                && (old.contains(&new) || new.contains(&old))
        })
}

/// `id` if the row exists, otherwise `None` (a bad reference must not sink the analysis).
async fn existing(
    conn: &mut SqliteConnection,
    table: &'static str,
    id: &Option<String>,
) -> Result<Option<String>> {
    let Some(id) = id else { return Ok(None) };
    let found: Option<i64> = sqlx::query_scalar(&format!("SELECT 1 FROM {table} WHERE id = ?"))
        .bind(id)
        .fetch_optional(conn)
        .await?;
    Ok(found.map(|_| id.clone()))
}

async fn clean_quote(conn: &mut SqliteConnection, quote: &Quote) -> Result<Quote> {
    Ok(Quote {
        segment_id: existing(conn, "transcript_segments", &quote.segment_id).await?,
        speaker_id: existing(conn, "meeting_speakers", &quote.speaker_id).await?,
        ..quote.clone()
    })
}

/// Replace the summary, decisions, open questions and pending suggestions with a new
/// analysis. Accepted and dismissed suggestions stay, and a new suggestion that overlaps
/// one of them is not added again.
pub async fn apply_analysis(
    conn: &mut SqliteConnection,
    meeting_id: &str,
    analysis: &Analysis,
) -> Result<()> {
    let meeting = meetings::get(conn, meeting_id).await?;
    let transcript = meetings::transcript_text(conn, &meeting).await?;
    sqlx::query(
        "UPDATE meetings SET summary = ?, analysis_error = NULL, analysis_outdated = 0,
                analyzed_transcript = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&analysis.summary)
    .bind(transcript)
    .bind(now_iso())
    .bind(meeting_id)
    .execute(&mut *conn)
    .await?;
    sqlx::query("DELETE FROM meeting_items WHERE meeting_id = ?")
        .bind(meeting_id)
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM suggestions WHERE meeting_id = ? AND status = 'pending'")
        .bind(meeting_id)
        .execute(&mut *conn)
        .await?;
    let handled: Vec<(String, QuoteSource)> = sqlx::query_as::<_, (String, QuoteSource)>(
        "SELECT quote_text, quote_source FROM suggestions WHERE meeting_id = ?",
    )
    .bind(meeting_id)
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .map(|(text, source)| (normalize(&text), source))
    .collect();

    for (position, item) in analysis.items.iter().enumerate() {
        let item = NewItem {
            quote: clean_quote(conn, &item.quote).await?,
            ..item.clone()
        };
        insert_item(conn, meeting_id, &item, position as i64).await?;
    }
    let now = now_iso();
    let mut added = 0;
    for new in &analysis.suggestions {
        let title = new.title.trim();
        if title.is_empty() || overlaps(&handled, &new.quote) {
            continue;
        }
        // A malformed due date or a dangling reference is dropped, not rejected.
        let clean = NewSuggestion {
            due_at: new
                .due_at
                .clone()
                .filter(|due| tasks::validate_due(Some(due), false).is_ok()),
            assignee_person_id: existing(conn, "people", &new.assignee_person_id).await?,
            assignee_speaker_id: existing(conn, "meeting_speakers", &new.assignee_speaker_id)
                .await?,
            board_id: existing(conn, "boards", &new.board_id).await?,
            quote: clean_quote(conn, &new.quote).await?,
            ..new.clone()
        };
        insert_suggestion(conn, meeting_id, &clean, title, &now).await?;
        added += 1;
    }
    // A speaker named while the analysis ran (its context is a snapshot) still counts.
    sqlx::query(
        "UPDATE suggestions SET assignee_person_id =
             (SELECT person_id FROM meeting_speakers WHERE id = suggestions.assignee_speaker_id)
         WHERE meeting_id = ? AND status = 'pending'
           AND assignee_person_id IS NULL AND assignee_speaker_id IS NOT NULL",
    )
    .bind(meeting_id)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "meeting",
        meeting_id,
        "analysis_applied",
        json!({
            "items": analysis.items.len(),
            "suggestions": added,
            "skipped": analysis.suggestions.len() - added,
        }),
    )
    .await
}

pub async fn analysis_failed(
    conn: &mut SqliteConnection,
    meeting_id: &str,
    message: &str,
) -> Result<()> {
    meetings::get(conn, meeting_id).await?;
    sqlx::query("UPDATE meetings SET analysis_error = ?, updated_at = ? WHERE id = ?")
        .bind(message)
        .bind(now_iso())
        .bind(meeting_id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "meeting",
        meeting_id,
        "analysis_failed",
        json!({ "message": message }),
    )
    .await
}

pub async fn update(
    conn: &mut SqliteConnection,
    id: &str,
    input: &UpdateSuggestionInput,
) -> Result<Suggestion> {
    let before = get_pending(conn, id).await?;
    let title = match &input.title {
        Some(title) => required(title, "title_required", "Suggestion title")?,
        None => before.title.clone(),
    };
    let description_md =
        (input.description_md.clone()).unwrap_or_else(|| before.description_md.clone());
    let assignee =
        (input.assignee_person_id.clone()).unwrap_or_else(|| before.assignee_person_id.clone());
    if let Some(Some(person)) = &input.assignee_person_id {
        people::get(conn, person).await?;
    }
    // Picked by hand: naming the speaker later no longer changes it.
    let speaker_id = (assignee == before.assignee_person_id)
        .then(|| before.assignee_speaker_id.clone())
        .flatten();
    let due_at = input
        .due_at
        .clone()
        .unwrap_or_else(|| before.due_at.clone());
    tasks::validate_due(due_at.as_deref(), false)?;
    let board_id = input
        .board_id
        .clone()
        .unwrap_or_else(|| before.board_id.clone());
    if let Some(Some(board)) = &input.board_id {
        if boards::get(conn, board).await?.archived_at.is_some() {
            return Err(CoreError::invalid(
                "board_archived",
                "Cannot suggest an archived board",
            ));
        }
    }

    let mut changes = Changes::new();
    changes.track("title", &before.title, &title);
    changes.track("descriptionMd", &before.description_md, &description_md);
    changes.track("assigneePersonId", &before.assignee_person_id, &assignee);
    changes.track(
        "assigneeSpeakerId",
        &before.assignee_speaker_id,
        &speaker_id,
    );
    changes.track("dueAt", &before.due_at, &due_at);
    changes.track("boardId", &before.board_id, &board_id);
    if changes.is_empty() {
        return Ok(before);
    }
    sqlx::query(
        "UPDATE suggestions SET title = ?, description_md = ?, assignee_person_id = ?,
                                assignee_speaker_id = ?, due_at = ?, board_id = ?, updated_at = ?
         WHERE id = ?",
    )
    .bind(&title)
    .bind(&description_md)
    .bind(&assignee)
    .bind(&speaker_id)
    .bind(&due_at)
    .bind(&board_id)
    .bind(now_iso())
    .bind(id)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "suggestion",
        id,
        "updated",
        changes.into_payload(),
    )
    .await?;
    get(conn, id).await
}

/// Create the task on the suggestion's board (first column) with the meeting quote as
/// its source.
pub async fn accept(conn: &mut SqliteConnection, id: &str) -> Result<TaskDetail> {
    let suggestion = get_pending(conn, id).await?;
    let board_id = suggestion.board_id.clone().ok_or_else(|| {
        CoreError::invalid(
            "board_required",
            "Pick a board before accepting the suggestion",
        )
    })?;
    let from_transcript = suggestion.quote.source == QuoteSource::Transcript;
    let task = tasks::create(
        conn,
        &crate::model::CreateTaskInput {
            title: suggestion.title.clone(),
            description_md: suggestion.description_md.clone(),
            assignee_person_id: suggestion.assignee_person_id.clone(),
            due_at: suggestion.due_at.clone(),
            due_has_time: false,
            boards: vec![BoardPlacement {
                board_id,
                column_id: None,
                placement: Placement::End,
            }],
            source: Some(TaskSource {
                meeting_id: Some(suggestion.meeting_id.clone()),
                quote: Some(suggestion.quote.text.clone()),
                start_ms: suggestion.quote.start_ms.filter(|_| from_transcript),
                end_ms: suggestion.quote.end_ms.filter(|_| from_transcript),
            }),
        },
    )
    .await?;
    sqlx::query(
        "UPDATE suggestions SET status = 'accepted', task_id = ?, updated_at = ? WHERE id = ?",
    )
    .bind(&task.id)
    .bind(now_iso())
    .bind(id)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "suggestion",
        id,
        "accepted",
        json!({ "taskId": task.id, "meetingId": suggestion.meeting_id }),
    )
    .await?;
    tasks::detail(conn, &task.id).await
}

/// Accept every pending suggestion of the meeting that has a usable board (not
/// archived, with a column); the rest stay pending.
pub async fn accept_all(conn: &mut SqliteConnection, meeting_id: &str) -> Result<Vec<TaskDetail>> {
    meetings::get(conn, meeting_id).await?;
    let ids: Vec<String> = sqlx::query_scalar(
        "SELECT s.id FROM suggestions s JOIN boards b ON b.id = s.board_id
         WHERE s.meeting_id = ? AND s.status = 'pending' AND b.archived_at IS NULL
           AND EXISTS (SELECT 1 FROM board_columns c WHERE c.board_id = b.id)
         ORDER BY s.quote_start_ms IS NULL, s.quote_start_ms, s.rowid",
    )
    .bind(meeting_id)
    .fetch_all(&mut *conn)
    .await?;
    let mut accepted = Vec::with_capacity(ids.len());
    for id in ids {
        accepted.push(accept(conn, &id).await?);
    }
    Ok(accepted)
}

pub async fn dismiss(conn: &mut SqliteConnection, id: &str) -> Result<()> {
    get_pending(conn, id).await?;
    sqlx::query("UPDATE suggestions SET status = 'dismissed', updated_at = ? WHERE id = ?")
        .bind(now_iso())
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(conn, None, "suggestion", id, "dismissed", json!({})).await
}

/// Undo a dismissal: the suggestion is pending again (an accepted one stays accepted).
pub async fn restore(conn: &mut SqliteConnection, id: &str) -> Result<Suggestion> {
    if get(conn, id).await?.status != SuggestionStatus::Dismissed {
        return Err(CoreError::invalid(
            "suggestion_not_dismissed",
            "Only a dismissed suggestion can be restored",
        ));
    }
    sqlx::query("UPDATE suggestions SET status = 'pending', updated_at = ? WHERE id = ?")
        .bind(now_iso())
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(conn, None, "suggestion", id, "restored", json!({})).await?;
    get(conn, id).await
}
