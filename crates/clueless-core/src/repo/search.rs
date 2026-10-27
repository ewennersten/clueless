use sqlx::SqliteConnection;

use crate::model::{MeetingHit, SearchHit};
use crate::Result;

/// Turn user input into an FTS5 query: every word must match, as a prefix.
/// Quotes are stripped so input can never inject FTS syntax.
fn fts_query(input: &str) -> Option<String> {
    let terms: Vec<String> = input
        .split_whitespace()
        .map(|word| word.replace('"', ""))
        .filter(|word| !word.is_empty())
        .map(|word| format!("\"{word}\"*"))
        .collect();
    (!terms.is_empty()).then(|| terms.join(" "))
}

/// Full-text search over task titles and descriptions (archived tasks excluded),
/// best matches first.
pub async fn search_tasks(
    conn: &mut SqliteConnection,
    query: &str,
    limit: i64,
) -> Result<Vec<SearchHit>> {
    let Some(fts) = fts_query(query) else {
        return Ok(Vec::new());
    };
    let rows = sqlx::query_as::<_, (String, String, String)>(
        "SELECT t.id, t.title, snippet(tasks_fts, -1, '[', ']', '…', 12)
         FROM tasks_fts JOIN tasks t ON t.id = tasks_fts.task_id
         WHERE tasks_fts MATCH ? AND t.archived_at IS NULL
         ORDER BY rank
         LIMIT ?",
    )
    .bind(fts)
    .bind(limit)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(task_id, title, snippet)| SearchHit {
            task_id,
            title,
            snippet,
        })
        .collect())
}

/// Full-text search over meeting titles, notes and transcript segments: one hit per
/// meeting (its best match), best matches first.
pub async fn search_meetings(
    conn: &mut SqliteConnection,
    query: &str,
    limit: i64,
) -> Result<Vec<MeetingHit>> {
    let Some(fts) = fts_query(query) else {
        return Ok(Vec::new());
    };
    // MIN(score) makes SQLite take the bare columns from the best row of each meeting.
    let rows = sqlx::query_as::<_, (String, Option<String>, String)>(
        "SELECT meeting_id, title, snippet, MIN(score) FROM (
             SELECT m.id AS meeting_id, m.title AS title, rank AS score,
                    snippet(meetings_fts, -1, '[', ']', '…', 12) AS snippet
             FROM meetings_fts JOIN meetings m ON m.id = meetings_fts.meeting_id
             WHERE meetings_fts MATCH ?
             UNION ALL
             SELECT m.id, m.title, rank,
                    snippet(segments_fts, 2, '[', ']', '…', 12)
             FROM segments_fts JOIN meetings m ON m.id = segments_fts.meeting_id
             WHERE segments_fts MATCH ?
         )
         GROUP BY meeting_id
         ORDER BY MIN(score)
         LIMIT ?",
    )
    .bind(&fts)
    .bind(&fts)
    .bind(limit)
    .fetch_all(conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(meeting_id, title, snippet)| MeetingHit {
            meeting_id,
            title,
            snippet,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::fts_query;

    #[test]
    fn builds_prefix_and_query_and_strips_quotes() {
        assert_eq!(fts_query("  "), None);
        assert_eq!(fts_query("möte bud").as_deref(), Some("\"möte\"* \"bud\"*"));
        assert_eq!(fts_query("a\"b OR").as_deref(), Some("\"ab\"* \"OR\"*"));
    }
}
