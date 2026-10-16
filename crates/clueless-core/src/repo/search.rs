use sqlx::SqliteConnection;

use crate::model::SearchHit;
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
