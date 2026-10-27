//! Phase 2 meetings: persistence rules.

mod common;

use common::*;

#[tokio::test]
async fn legacy_meeting_tables_are_gone() {
    let s = store().await;
    for t in [
        "transcripts",
        "summary_processes",
        "transcript_chunks",
        "meeting_notes",
    ] {
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM sqlite_master WHERE name = ?")
            .bind(t)
            .fetch_one(s.pool())
            .await
            .unwrap();
        assert_eq!(n, 0, "{t} still exists");
    }
}
