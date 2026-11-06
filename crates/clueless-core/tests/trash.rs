//! The task trash: hiding, restoring, deleting for good (docs/SPEC.md §2 "Trash").

mod common;

use clueless_core::model::*;
use clueless_core::order::Placement;
use clueless_core::Store;
use common::*;
use serde_json::json;

async fn count(s: &Store, sql: &str, id: &str) -> i64 {
    sqlx::query_scalar(sql)
        .bind(id)
        .fetch_one(s.pool())
        .await
        .unwrap()
}

async fn activity(s: &Store, task_id: &str, action: &str) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM activity_log WHERE task_id = ? AND action = ?")
        .bind(task_id)
        .bind(action)
        .fetch_one(s.pool())
        .await
        .unwrap()
}

#[tokio::test]
async fn trashed_task_is_hidden_everywhere() {
    let s = store().await;
    let (b, cols) = board(&s, "B").await;
    let anna = s
        .person_create(PersonInput {
            display_name: "Anna".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    let t = task(&s, "Budget", vec![on(&b, Some(&cols[0]))]).await;
    let id = t.task.id.clone();
    s.task_update(
        id.clone(),
        UpdateTaskInput {
            assignee_person_id: Some(Some(anna.id.clone())),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    let by_anna = TaskFilter {
        assignee_person_id: Some(anna.id.clone()),
        ..Default::default()
    };
    assert_eq!(s.tasks_list(by_anna.clone()).await.unwrap().len(), 1);

    let trashed = s.tasks_trash(vec![id.clone()]).await.unwrap();
    assert_eq!(trashed.len(), 1);
    assert!(trashed[0].deleted_at.is_some());

    assert!(s
        .tasks_list(TaskFilter::default())
        .await
        .unwrap()
        .is_empty());
    assert!(s.tasks_list(by_anna).await.unwrap().is_empty());
    assert!(s.board_view(b.id.clone()).await.unwrap().cards.is_empty());
    assert!(s
        .search_tasks("budget".into(), None)
        .await
        .unwrap()
        .is_empty());

    let in_trash = s.trash_list().await.unwrap();
    assert_eq!(in_trash.len(), 1);
    assert_eq!(in_trash[0].task.id, id);
    assert!(s.task_get(id).await.unwrap().task.deleted_at.is_some());
}

#[tokio::test]
async fn restore_puts_it_back_where_it_was() {
    let s = store().await;
    let (b1, c1) = board(&s, "One").await;
    let (b2, c2) = board(&s, "Two").await;
    task(&s, "First", vec![on(&b1, Some(&c1[1]))]).await;
    let mid = task(
        &s,
        "Middle",
        vec![on(&b1, Some(&c1[1])), on(&b2, Some(&c2[1]))],
    )
    .await
    .task
    .id;
    task(&s, "Last", vec![on(&b1, Some(&c1[1]))]).await;

    let before = s.task_get(mid.clone()).await.unwrap().memberships;
    assert_eq!(before.len(), 2);
    s.tasks_trash(vec![mid.clone()]).await.unwrap();
    // The other cards close ranks and nothing is left in the column for it.
    assert_eq!(
        layout(&s, &b1.id).await[1].1,
        vec!["First".to_string(), "Last".to_string()]
    );
    let restored = s.tasks_restore(vec![mid.clone()]).await.unwrap();
    assert_eq!(restored[0].deleted_at, None);

    let after = s.task_get(mid).await.unwrap();
    assert_eq!(after.task.deleted_at, None);
    assert_eq!(after.memberships, before);
    assert_eq!(
        layout(&s, &b1.id).await[1].1,
        vec![
            "First".to_string(),
            "Middle".to_string(),
            "Last".to_string()
        ]
    );
}

#[tokio::test]
async fn bulk_commands_are_all_or_nothing() {
    let s = store().await;
    let a = task(&s, "A", vec![]).await.task.id;
    let b = task(&s, "B", vec![]).await.task.id;

    let err = s
        .tasks_trash(vec![a.clone(), "missing".into()])
        .await
        .unwrap_err();
    assert_eq!(err.code(), "not_found");
    assert_eq!(s.task_get(a.clone()).await.unwrap().task.deleted_at, None);

    let err = s
        .tasks_restore(vec![a.clone(), "missing".into()])
        .await
        .unwrap_err();
    assert_eq!(err.code(), "not_found");

    // `a` is trashed, `b` is not: deleting both for good changes nothing.
    s.tasks_trash(vec![a.clone()]).await.unwrap();
    let err = s
        .tasks_delete_forever(vec![a.clone(), b.clone()])
        .await
        .unwrap_err();
    assert_eq!(err.code(), "not_in_trash");
    s.task_get(a).await.unwrap();
    s.task_get(b).await.unwrap();
}

#[tokio::test]
async fn trash_and_restore_are_idempotent() {
    let s = store().await;
    let id = task(&s, "A", vec![]).await.task.id;

    s.tasks_restore(vec![id.clone()]).await.unwrap();
    assert_eq!(activity(&s, &id, "restored").await, 0);

    let first = s.tasks_trash(vec![id.clone(), id.clone()]).await.unwrap();
    assert_eq!(first.len(), 1, "ids are de-duplicated");
    let stamp = first[0].deleted_at.clone().unwrap();
    assert_eq!(first[0].updated_at, stamp);
    let again = s.tasks_trash(vec![id.clone()]).await.unwrap();
    assert_eq!(again[0].deleted_at.as_deref(), Some(stamp.as_str()));
    assert_eq!(activity(&s, &id, "trashed").await, 1);

    s.tasks_restore(vec![id.clone()]).await.unwrap();
    s.tasks_restore(vec![id.clone()]).await.unwrap();
    assert_eq!(activity(&s, &id, "restored").await, 1);

    assert!(s.tasks_trash(vec![]).await.unwrap().is_empty());
    s.tasks_delete_forever(vec![]).await.unwrap();
}

#[tokio::test]
async fn delete_forever_removes_the_task_and_its_data() {
    let s = store().await;
    let (b, cols) = board(&s, "B").await;
    let note = s
        .property_create(CreatePropertyInput {
            name: "Note".into(),
            kind: PropertyType::Text,
            config: None,
            options: vec![],
            placement: Placement::End,
        })
        .await
        .unwrap();
    let id = task(&s, "Secret plan", vec![on(&b, Some(&cols[0]))])
        .await
        .task
        .id;
    s.comment_add(id.clone(), "hej".into()).await.unwrap();
    s.checklist_add(id.clone(), None, "steg".into(), Placement::End)
        .await
        .unwrap();
    s.property_value_set(id.clone(), note.id.clone(), json!("x"))
        .await
        .unwrap();
    s.task_card_field_set(id.clone(), "assignee".into(), Some(false))
        .await
        .unwrap();

    s.task_update(
        id.clone(),
        UpdateTaskInput {
            title: Some("Secret plan v2".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let history: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM activity_log WHERE task_id = ?")
        .bind(&id)
        .fetch_one(s.pool())
        .await
        .unwrap();
    assert!(history >= 5, "the task has history to purge");

    s.tasks_trash(vec![id.clone()]).await.unwrap();
    s.tasks_delete_forever(vec![id.clone()]).await.unwrap();

    assert_eq!(
        s.task_get(id.clone()).await.unwrap_err().code(),
        "not_found"
    );
    for table in [
        "SELECT COUNT(*) FROM tasks WHERE id = ?",
        "SELECT COUNT(*) FROM comments WHERE task_id = ?",
        "SELECT COUNT(*) FROM checklist_items WHERE task_id = ?",
        "SELECT COUNT(*) FROM task_property_values WHERE task_id = ?",
        "SELECT COUNT(*) FROM task_card_fields WHERE task_id = ?",
        "SELECT COUNT(*) FROM board_tasks WHERE task_id = ?",
        "SELECT COUNT(*) FROM tasks_fts WHERE task_id = ?",
    ] {
        assert_eq!(count(&s, table, &id).await, 0, "{table}");
    }
    // The history is purged; one bare "deleted" row stays, with no title.
    let rows: Vec<(String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT entity_type, action, payload_json, task_id FROM activity_log
         WHERE task_id = ?1 OR entity_id = ?1",
    )
    .bind(&id)
    .fetch_all(s.pool())
    .await
    .unwrap();
    assert_eq!(rows.len(), 1, "{rows:?}");
    let (entity, action, payload, task_id) = &rows[0];
    assert_eq!((entity.as_str(), action.as_str()), ("task", "deleted"));
    assert_eq!(task_id, &None);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(payload).unwrap(),
        json!({})
    );
}

#[tokio::test]
async fn delete_forever_keeps_the_suggestion_and_meeting() {
    let s = store().await;
    let (b, _) = board(&s, "B").await;
    let m = s
        .meeting_create(CreateMeetingInput {
            title: Some("Möte".into()),
            language: "sv".into(),
        })
        .await
        .unwrap();
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "S".into(),
            items: vec![],
            suggestions: vec![NewSuggestion {
                title: "Skicka offert".into(),
                description_md: None,
                assignee_person_id: None,
                assignee_speaker_id: None,
                due_at: None,
                board_id: Some(b.id.clone()),
                quote: Quote {
                    text: "jag skickar offerten".into(),
                    source: QuoteSource::Transcript,
                    segment_id: None,
                    speaker_id: None,
                    start_ms: Some(1000),
                    end_ms: Some(2000),
                    note_line: None,
                },
            }],
        },
    )
    .await
    .unwrap();
    let sug = s
        .suggestions_list(Some(m.id.clone()))
        .await
        .unwrap()
        .remove(0);
    let t = s.suggestion_accept(sug.id.clone()).await.unwrap();

    s.tasks_trash(vec![t.task.id.clone()]).await.unwrap();
    s.tasks_delete_forever(vec![t.task.id.clone()])
        .await
        .unwrap();

    let saved: (SuggestionStatus, Option<String>) =
        sqlx::query_as("SELECT status, task_id FROM suggestions WHERE id = ?")
            .bind(&sug.id)
            .fetch_one(s.pool())
            .await
            .unwrap();
    assert_eq!(saved, (SuggestionStatus::Accepted, None));
    s.meeting_get(m.id).await.unwrap();
}

#[tokio::test]
async fn trash_empty_deletes_only_trashed_tasks() {
    let s = store().await;
    let a = task(&s, "A", vec![]).await.task.id;
    let b = task(&s, "B", vec![]).await.task.id;
    s.tasks_trash(vec![a.clone()]).await.unwrap();

    s.trash_empty().await.unwrap();
    assert_eq!(s.task_get(a).await.unwrap_err().code(), "not_found");
    s.task_get(b).await.unwrap();
    assert!(s.trash_list().await.unwrap().is_empty());
}

#[tokio::test]
async fn trash_list_is_most_recently_trashed_first() {
    let s = store().await;
    let a = task(&s, "A", vec![]).await.task.id;
    let b = task(&s, "B", vec![]).await.task.id;
    let c = task(&s, "C", vec![]).await.task.id;
    s.tasks_trash(vec![b.clone()]).await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    s.tasks_trash(vec![a.clone(), c.clone()]).await.unwrap();
    let order: Vec<String> = s
        .trash_list()
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.task.id)
        .collect();
    assert_eq!(order.last(), Some(&b));
    assert_eq!(order.len(), 3);
}

#[tokio::test]
async fn column_delete_ignores_trashed_cards() {
    let s = store().await;

    // (1) Only a trashed task in the column: no target needed. It lands in the first
    // remaining column, and no completion rule runs although that column marks complete.
    let (b, _) = board(&s, "B").await;
    let done = s
        .column_create(CreateColumnInput {
            board_id: b.id.clone(),
            name: "Shipped".into(),
            marks_complete: true,
            placement: Placement::Start,
            ..Default::default()
        })
        .await
        .unwrap();
    let x = s
        .column_create(CreateColumnInput {
            board_id: b.id.clone(),
            name: "X".into(),
            placement: Placement::Start,
            ..Default::default()
        })
        .await
        .unwrap();
    // Order is now X, Shipped (marks complete), To do, Doing, Done.
    let t = task(&s, "Old", vec![on(&b, Some(&x))]).await.task.id;
    s.tasks_trash(vec![t.clone()]).await.unwrap();
    s.column_delete(x.id.clone(), None).await.unwrap();
    let m = membership(&s, &t, &b.id).await;
    assert_eq!(m.column_id, done.id);
    assert_eq!(s.task_get(t.clone()).await.unwrap().task.completed_at, None);

    // (2) A visible and a trashed task: the column is not empty; with a target both move.
    let (b2, c2) = board(&s, "B2").await;
    let visible = task(&s, "Visible", vec![on(&b2, Some(&c2[0]))])
        .await
        .task
        .id;
    let hidden = task(&s, "Hidden", vec![on(&b2, Some(&c2[0]))])
        .await
        .task
        .id;
    s.tasks_trash(vec![hidden.clone()]).await.unwrap();
    let err = s.column_delete(c2[0].id.clone(), None).await.unwrap_err();
    assert_eq!(err.code(), "column_not_empty");
    s.column_delete(c2[0].id.clone(), Some(c2[2].id.clone()))
        .await
        .unwrap();
    assert_eq!(membership(&s, &visible, &b2.id).await.column_id, c2[2].id);
    assert_eq!(membership(&s, &hidden, &b2.id).await.column_id, c2[2].id);
    assert!(s
        .task_get(visible)
        .await
        .unwrap()
        .task
        .completed_at
        .is_some());
    assert_eq!(
        s.task_get(hidden).await.unwrap().task.completed_at,
        None,
        "a trashed task is moved by placement only"
    );

    // (3) Deleting the board's last column with only a trashed task in it drops the
    // placement; the restored task has no membership on that board.
    let (b3, c3) = board(&s, "B3").await;
    let lone = task(&s, "Lone", vec![on(&b3, Some(&c3[1]))]).await.task.id;
    s.tasks_trash(vec![lone.clone()]).await.unwrap();
    for col in [&c3[0], &c3[2]] {
        s.column_delete(col.id.clone(), None).await.unwrap();
    }
    s.column_delete(c3[1].id.clone(), None).await.unwrap();
    s.tasks_restore(vec![lone.clone()]).await.unwrap();
    assert!(s.task_get(lone).await.unwrap().memberships.is_empty());
}
