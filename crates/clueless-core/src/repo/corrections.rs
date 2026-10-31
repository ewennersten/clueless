//! Transcript corrections and the word list.
//!
//! A correction changes segment texts and rewrites the stored quotes of decisions,
//! questions and suggestions (of every status) in those segments the same way, so
//! quotes stay verbatim and a re-run still recognises handled suggestions. Accepted
//! tasks are never touched. Each correction returns its inverse for the undo toast.

use serde_json::json;
use sqlx::SqliteConnection;

use crate::activity;
use crate::correct::{count_changes, replace_exact, replace_word, word_change};
use crate::extract::normalize;
use crate::model::{
    Correction, CorrectionUndo, Meeting, MeetingStatus, Segment, SegmentCorrection, TextRestore,
    VocabularyEntry, VocabularyState, WordChange,
};
use crate::repo::{meetings, people, required};
use crate::util::{new_id, now_iso};
use crate::vocabulary_prompt::{vocabulary_prompt, VocabularyPrompt};
use crate::{CoreError, Result};

/// Tables whose rows quote a segment in `quote_text` / `quote_segment_id`.
const QUOTE_TABLES: [&str; 2] = ["meeting_items", "suggestions"];

/// While the meeting is recorded, transcribed or analysed, the pipeline would
/// overwrite (or ignore) an edit.
fn editable(meeting: &Meeting) -> Result<()> {
    if meeting.status != MeetingStatus::Ready {
        return Err(CoreError::invalid(
            "busy",
            format!("The meeting is {:?}", meeting.status),
        ));
    }
    Ok(())
}

async fn segment(
    conn: &mut SqliteConnection,
    meeting_id: Option<&str>,
    id: &str,
) -> Result<Option<Segment>> {
    Ok(sqlx::query_as::<_, Segment>(
        "SELECT * FROM transcript_segments WHERE id = ?1 AND (?2 IS NULL OR meeting_id = ?2)",
    )
    .bind(id)
    .bind(meeting_id)
    .fetch_optional(conn)
    .await?)
}

async fn set_text(conn: &mut SqliteConnection, id: &str, text: &str) -> Result<()> {
    sqlx::query("UPDATE transcript_segments SET text = ? WHERE id = ?")
        .bind(text)
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
}

async fn set_quote(
    conn: &mut SqliteConnection,
    table: &str,
    meeting_id: &str,
    id: &str,
    text: &str,
) -> Result<u64> {
    let sql = format!("UPDATE {table} SET quote_text = ? WHERE id = ? AND meeting_id = ?");
    Ok(sqlx::query(&sql)
        .bind(text)
        .bind(id)
        .bind(meeting_id)
        .execute(conn)
        .await?
        .rows_affected())
}

/// Returns the `updated_at` it wrote.
async fn set_outdated(
    conn: &mut SqliteConnection,
    meeting_id: &str,
    outdated: bool,
) -> Result<String> {
    let now = now_iso();
    sqlx::query("UPDATE meetings SET analysis_outdated = ?, updated_at = ? WHERE id = ?")
        .bind(outdated)
        .bind(&now)
        .bind(meeting_id)
        .execute(conn)
        .await?;
    Ok(now)
}

/// `quote` is in `line` as whole words, compared as the analysis finds quotes.
fn within(quote: &str, line: &str) -> bool {
    format!(" {} ", normalize(line)).contains(&format!(" {} ", normalize(quote)))
}

/// Rewrite the quotes in `table` that start in one of `segment_ids` with `with`;
/// returns the old texts of the rows that changed.
async fn rewrite_quotes(
    conn: &mut SqliteConnection,
    table: &str,
    meeting_id: &str,
    segment_ids: &[&str],
    with: &(dyn Fn(&str) -> String + Sync),
) -> Result<Vec<TextRestore>> {
    let mut old = Vec::new();
    let sql = format!("SELECT id, quote_text AS text FROM {table} WHERE quote_segment_id = ?");
    for segment_id in segment_ids {
        let rows = sqlx::query_as::<_, TextRestore>(&sql)
            .bind(segment_id)
            .fetch_all(&mut *conn)
            .await?;
        for row in rows {
            let text = with(&row.text);
            if text != row.text {
                set_quote(conn, table, meeting_id, &row.id, &text).await?;
                old.push(row);
            }
        }
    }
    Ok(old)
}

/// Correct one segment's text. When the edit changed one run of words, the quotes in
/// the segment get the same replacement and `others` counts the occurrences a
/// "replace everywhere" would still change. A quote of the line that the edit broke
/// otherwise (words deleted, a repeated word changed once) becomes the whole new line.
pub async fn correct_segment(
    conn: &mut SqliteConnection,
    segment_id: &str,
    text: &str,
) -> Result<SegmentCorrection> {
    let before = segment(conn, None, segment_id)
        .await?
        .ok_or_else(|| CoreError::not_found("segment", segment_id))?;
    let meeting = meetings::get(conn, &before.meeting_id).await?;
    editable(&meeting)?;
    let text = required(text, "empty_text", "Segment text")?;
    if text == before.text {
        return Err(CoreError::invalid("unchanged", "The text is unchanged"));
    }
    set_text(conn, segment_id, &text).await?;
    let change = word_change(&before.text, &text);
    let follow = |quote: &str| {
        let new = match &change {
            Some(c) => replace_exact(quote, &c.from, &c.to),
            None => quote.to_string(),
        };
        match within(quote, &before.text) && !within(&new, &text) {
            true => text.clone(),
            false => new,
        }
    };
    let mut quotes = [Vec::new(), Vec::new()];
    for (table, old) in QUOTE_TABLES.iter().zip(&mut quotes) {
        *old = rewrite_quotes(conn, table, &meeting.id, &[segment_id], &follow).await?;
    }
    let mut others = 0;
    if let Some(change) = &change {
        others = meetings::current_segments(conn, &meeting)
            .await?
            .iter()
            .map(|s| count_changes(&s.text, &change.from, &change.to))
            .sum::<usize>() as i64;
    }
    let corrected_at = set_outdated(conn, &meeting.id, true).await?;
    let [items, suggestions] = quotes;
    activity::record(
        conn,
        None,
        "meeting",
        &meeting.id,
        "transcript_corrected",
        json!({ "segmentId": segment_id, "items": items.len(), "suggestions": suggestions.len() }),
    )
    .await?;
    let undo = CorrectionUndo {
        meeting_id: meeting.id,
        segments: vec![TextRestore {
            id: before.id.clone(),
            text: before.text.clone(),
        }],
        items,
        suggestions,
        vocabulary_id: None,
        was_outdated: meeting.analysis_outdated,
        corrected_at,
    };
    Ok(SegmentCorrection {
        segment: Segment { text, ..before },
        change,
        others,
        undo,
    })
}

/// Replace `change.from` with `change.to` in the meeting's current transcript and in
/// the quotes in the changed segments; optionally add `change.to` to the word list.
pub async fn apply_word(
    conn: &mut SqliteConnection,
    meeting_id: &str,
    change: &WordChange,
    add_to_vocabulary: bool,
) -> Result<Correction> {
    let meeting = meetings::get(conn, meeting_id).await?;
    editable(&meeting)?;
    required(&change.from, "empty_text", "Word")?;
    required(&change.to, "empty_text", "Word")?;
    let mut segments = Vec::new();
    let mut old = Vec::new();
    for segment in meetings::current_segments(conn, &meeting).await? {
        let text = replace_word(&segment.text, &change.from, &change.to);
        if text != segment.text {
            set_text(conn, &segment.id, &text).await?;
            old.push(TextRestore {
                id: segment.id.clone(),
                text: segment.text.clone(),
            });
            segments.push(Segment { text, ..segment });
        }
    }
    let ids: Vec<&str> = segments.iter().map(|s| s.id.as_str()).collect();
    let mut quotes = [Vec::new(), Vec::new()];
    let follow = |quote: &str| replace_word(quote, &change.from, &change.to);
    for (table, rows) in QUOTE_TABLES.iter().zip(&mut quotes) {
        *rows = rewrite_quotes(conn, table, meeting_id, &ids, &follow).await?;
    }
    let vocabulary_id = match add_to_vocabulary {
        true => insert_new_word(conn, &change.to).await?,
        false => None,
    };
    let corrected_at = match segments.is_empty() {
        true => meeting.updated_at.clone(),
        false => set_outdated(conn, meeting_id, true).await?,
    };
    let [items, suggestions] = quotes;
    // Quotes only change with their segments, so this is the whole "did anything happen" test.
    if !segments.is_empty() || vocabulary_id.is_some() {
        activity::record(
            conn,
            None,
            "meeting",
            meeting_id,
            "transcript_corrected",
            json!({
                "segments": segments.len(),
                "items": items.len(),
                "suggestions": suggestions.len(),
                "vocabularyId": vocabulary_id,
            }),
        )
        .await?;
    }
    Ok(Correction {
        segments,
        undo: CorrectionUndo {
            meeting_id: meeting.id,
            segments: old,
            items,
            suggestions,
            vocabulary_id,
            was_outdated: meeting.analysis_outdated,
            corrected_at,
        },
    })
}

/// Put back what a correction changed. Rows that are gone since (a re-run deletes
/// pending suggestions and all decisions) are skipped, never recreated. The earlier
/// "analysis outdated" flag comes back only if nothing changed the meeting since.
pub async fn undo(conn: &mut SqliteConnection, undo: &CorrectionUndo) -> Result<Vec<Segment>> {
    let meeting = meetings::get(conn, &undo.meeting_id).await?;
    editable(&meeting)?;
    let mut restored = Vec::new();
    for r in &undo.segments {
        if let Some(segment) = segment(conn, Some(&meeting.id), &r.id).await? {
            set_text(conn, &r.id, &r.text).await?;
            restored.push(Segment {
                text: r.text.clone(),
                ..segment
            });
        }
    }
    let mut quotes = 0;
    for (table, rows) in QUOTE_TABLES.iter().zip([&undo.items, &undo.suggestions]) {
        for r in rows {
            quotes += set_quote(conn, table, &meeting.id, &r.id, &r.text).await?;
        }
    }
    if let Some(id) = &undo.vocabulary_id {
        sqlx::query("DELETE FROM vocabulary WHERE id = ?")
            .bind(id)
            .execute(&mut *conn)
            .await?;
    }
    // shortcut: two meeting writes in the same millisecond look like one; fine at human speed.
    let untouched = meeting.updated_at == undo.corrected_at;
    set_outdated(conn, &meeting.id, undo.was_outdated || !untouched).await?;
    activity::record(
        conn,
        None,
        "meeting",
        &meeting.id,
        "transcript_correction_undone",
        json!({ "segments": restored.len(), "quotes": quotes, "vocabularyId": undo.vocabulary_id }),
    )
    .await?;
    Ok(restored)
}

// --- the word list --------------------------------------------------------

async fn entries(conn: &mut SqliteConnection) -> Result<Vec<VocabularyEntry>> {
    Ok(sqlx::query_as::<_, VocabularyEntry>(
        "SELECT id, text FROM vocabulary ORDER BY created_at, rowid",
    )
    .fetch_all(conn)
    .await?)
}

/// The fine pass's `initial_prompt`: the word list, then the names and aliases of People.
pub async fn prompt(conn: &mut SqliteConnection, language: &str) -> Result<VocabularyPrompt> {
    let words: Vec<String> = entries(&mut *conn)
        .await?
        .into_iter()
        .map(|e| e.text)
        .collect();
    let names: Vec<String> = people::list(conn)
        .await?
        .into_iter()
        // Me's seeded display name is a placeholder, not a word said in meetings; a
        // renamed Me and all aliases count.
        .flat_map(|p| {
            (!(p.is_me && p.display_name == "Me"))
                .then_some(p.display_name)
                .into_iter()
                .chain(p.aliases)
        })
        .collect();
    Ok(vocabulary_prompt(&words, &names, language))
}

/// In the order they were added; `left_out` are the entries the prompt has no room for.
pub async fn list_vocabulary(conn: &mut SqliteConnection) -> Result<VocabularyState> {
    Ok(VocabularyState {
        entries: entries(&mut *conn).await?,
        // The lead's length barely differs between languages.
        left_out: prompt(conn, "sv").await?.left_out,
    })
}

/// Unicode case-insensitive (SQLite's `lower` only folds ASCII).
async fn find_word(conn: &mut SqliteConnection, text: &str) -> Result<Option<VocabularyEntry>> {
    let wanted = text.to_lowercase();
    Ok(entries(conn)
        .await?
        .into_iter()
        .find(|e| e.text.to_lowercase() == wanted))
}

async fn insert_word(conn: &mut SqliteConnection, text: &str) -> Result<String> {
    let id = new_id();
    sqlx::query("INSERT INTO vocabulary (id, text, created_at) VALUES (?, ?, ?)")
        .bind(&id)
        .bind(text)
        .bind(now_iso())
        .execute(conn)
        .await?;
    Ok(id)
}

/// Add `text` unless it is blank or already listed; returns the new entry's id.
async fn insert_new_word(conn: &mut SqliteConnection, text: &str) -> Result<Option<String>> {
    let text = text.trim();
    if text.is_empty() || find_word(conn, text).await?.is_some() {
        return Ok(None);
    }
    Ok(Some(insert_word(conn, text).await?))
}

pub async fn add_word(conn: &mut SqliteConnection, text: &str) -> Result<VocabularyEntry> {
    let text = required(text, "empty_text", "Word")?;
    if find_word(conn, &text).await?.is_some() {
        return Err(CoreError::invalid(
            "duplicate",
            format!("\"{text}\" is already in the word list"),
        ));
    }
    let id = insert_word(conn, &text).await?;
    activity::record(
        conn,
        None,
        "vocabulary",
        &id,
        "created",
        json!({ "text": text }),
    )
    .await?;
    Ok(VocabularyEntry { id, text })
}

pub async fn delete_word(conn: &mut SqliteConnection, id: &str) -> Result<()> {
    let entry =
        sqlx::query_as::<_, VocabularyEntry>("SELECT id, text FROM vocabulary WHERE id = ?")
            .bind(id)
            .fetch_optional(&mut *conn)
            .await?
            .ok_or_else(|| CoreError::not_found("vocabulary", id))?;
    sqlx::query("DELETE FROM vocabulary WHERE id = ?")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "vocabulary",
        id,
        "deleted",
        json!({ "text": entry.text }),
    )
    .await
}
