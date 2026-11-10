//! Every mutation writes activity_log in the same transaction (docs/SPEC.md).
//!
//! Each step runs one mutating Store method and checks that the log grew and that
//! the newest entry is about the expected entity type. Keep this list in sync with
//! the mutating methods of `Store`.

mod common;

use clueless_core::model::*;
use clueless_core::order::Placement;
use clueless_core::Store;
use common::*;
use serde_json::json;

async fn count(s: &Store) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM activity_log")
        .fetch_one(s.pool())
        .await
        .unwrap()
}

async fn newest(s: &Store) -> (String, String, Option<String>) {
    sqlx::query_as(
        "SELECT entity_type, action, task_id FROM activity_log ORDER BY rowid DESC LIMIT 1",
    )
    .fetch_one(s.pool())
    .await
    .unwrap()
}

/// Run a mutation and assert it was logged against `entity`.
macro_rules! logged {
    ($s:expr, $entity:expr, $what:literal, $call:expr) => {{
        let before = count(&$s).await;
        let out = $call.await.expect($what);
        let after = count(&$s).await;
        assert!(after > before, "{} did not write activity_log", $what);
        let (entity, action, _) = newest(&$s).await;
        assert_eq!(
            entity, $entity,
            "{}: newest entry was {}/{}",
            $what, entity, action
        );
        out
    }};
}

#[tokio::test]
async fn every_mutation_writes_activity() {
    let s = store().await;

    // Boards and columns
    let b = logged!(
        s,
        "column",
        "board_create",
        s.board_create(CreateBoardInput {
            name: "B".into(),
            color_key: "cobalt".into(),
            columns: vec![NewColumnSpec {
                name: "Todo".into(),
                ..Default::default()
            }],
            placement: Placement::End,
        })
    );
    let b2 = logged!(
        s,
        "board",
        "board_create (no columns)",
        s.board_create(CreateBoardInput {
            name: "B2".into(),
            color_key: "signal".into(),
            columns: vec![],
            placement: Placement::End,
        })
    );
    logged!(
        s,
        "board",
        "board_update",
        s.board_update(
            b.id.clone(),
            UpdateBoardInput {
                name: Some("Board".into()),
                color_key: None
            }
        )
    );
    logged!(
        s,
        "board",
        "board_reorder",
        s.board_reorder(b2.id.clone(), Placement::Start)
    );
    logged!(
        s,
        "board",
        "board_set_archived",
        s.board_set_archived(b2.id.clone(), true)
    );
    logged!(
        s,
        "board",
        "board_set_archived (restore)",
        s.board_set_archived(b2.id.clone(), false)
    );
    logged!(
        s,
        "board",
        "board_card_field_set",
        s.board_card_field_set(b2.id.clone(), CardField::Description, true)
    );
    let todo = s.board_view(b.id.clone()).await.unwrap().columns[0].clone();
    let done = logged!(
        s,
        "column",
        "column_create",
        s.column_create(CreateColumnInput {
            board_id: b.id.clone(),
            name: "Done".into(),
            marks_complete: true,
            ..Default::default()
        })
    );
    let extra = logged!(
        s,
        "column",
        "column_create (extra)",
        s.column_create(CreateColumnInput {
            board_id: b.id.clone(),
            name: "Extra".into(),
            ..Default::default()
        })
    );
    logged!(
        s,
        "column",
        "column_update",
        s.column_update(
            extra.id.clone(),
            UpdateColumnInput {
                wip_limit: Some(Some(3)),
                ..Default::default()
            }
        )
    );
    logged!(
        s,
        "column",
        "column_reorder",
        s.column_reorder(extra.id.clone(), Placement::Start)
    );

    // People
    let anna = logged!(
        s,
        "person",
        "person_create",
        s.person_create(PersonInput {
            display_name: "Anna".into(),
            ..Default::default()
        })
    );
    logged!(
        s,
        "person",
        "person_update",
        s.person_update(
            anna.id.clone(),
            PersonInput {
                display_name: "Anna B".into(),
                ..Default::default()
            }
        )
    );

    // Tasks and membership
    let t = logged!(
        s,
        "task",
        "task_create",
        s.task_create(CreateTaskInput {
            title: "T".into(),
            boards: vec![on(&b, Some(&todo))],
            assignee_person_id: Some(anna.id.clone()),
            ..Default::default()
        })
    );
    let tid = t.task.id.clone();
    logged!(
        s,
        "task",
        "task_card_field_set",
        s.task_card_field_set(tid.clone(), "due".into(), Some(false))
    );
    logged!(
        s,
        "task",
        "task_update",
        s.task_update(
            tid.clone(),
            UpdateTaskInput {
                title: Some("T2".into()),
                ..Default::default()
            }
        )
    );
    logged!(
        s,
        "task",
        "task_move",
        s.task_move(tid.clone(), b.id.clone(), extra.id.clone(), Placement::End)
    );
    logged!(
        s,
        "task",
        "task_move into Done",
        s.task_move(tid.clone(), b.id.clone(), done.id.clone(), Placement::End)
    );
    logged!(
        s,
        "task",
        "task_set_completed false",
        s.task_set_completed(tid.clone(), false)
    );
    logged!(
        s,
        "task",
        "task_set_completed true",
        s.task_set_completed(tid.clone(), true)
    );
    let err = s
        .task_add_to_board(
            tid.clone(),
            BoardPlacement {
                board_id: b2.id.clone(),
                column_id: None,
                placement: Placement::End,
            },
        )
        .await
        .unwrap_err();
    assert_eq!(err.code(), "board_has_no_columns");
    let b2_col = logged!(
        s,
        "column",
        "column_create on b2",
        s.column_create(CreateColumnInput {
            board_id: b2.id.clone(),
            name: "Inbox".into(),
            ..Default::default()
        })
    );
    logged!(
        s,
        "task",
        "task_add_to_board",
        s.task_add_to_board(
            tid.clone(),
            BoardPlacement {
                board_id: b2.id.clone(),
                column_id: Some(b2_col.id.clone()),
                placement: Placement::End,
            }
        )
    );
    logged!(
        s,
        "task",
        "task_remove_from_board",
        s.task_remove_from_board(tid.clone(), b2.id.clone())
    );
    logged!(s, "task", "tasks_trash", s.tasks_trash(vec![tid.clone()]));
    logged!(
        s,
        "task",
        "tasks_restore",
        s.tasks_restore(vec![tid.clone()])
    );
    let gone = task(&s, "Gone", vec![]).await.task.id;
    s.tasks_trash(vec![gone.clone()]).await.unwrap();
    // Deleting for good purges the task's rows, so the count may fall: check the newest.
    s.tasks_delete_forever(vec![gone]).await.unwrap();
    let (entity, action, _) = newest(&s).await;
    assert_eq!((entity.as_str(), action.as_str()), ("task", "deleted"));
    let gone = task(&s, "Gone too", vec![]).await.task.id;
    s.tasks_trash(vec![gone]).await.unwrap();
    s.trash_empty().await.unwrap();
    let (entity, action, _) = newest(&s).await;
    assert_eq!((entity.as_str(), action.as_str()), ("task", "deleted"));

    // Properties
    let prio = logged!(
        s,
        "property_option",
        "property_create",
        s.property_create(CreatePropertyInput {
            name: "Prio".into(),
            kind: PropertyType::Select,
            config: None,
            options: vec![NewOptionSpec {
                label: "High".into(),
                color_key: "signal".into()
            }],
            placement: Placement::End,
        })
    );
    let est = logged!(
        s,
        "property",
        "property_create (number)",
        s.property_create(CreatePropertyInput {
            name: "Estimate".into(),
            kind: PropertyType::Number,
            config: None,
            options: vec![],
            placement: Placement::End,
        })
    );
    logged!(
        s,
        "property",
        "property_update",
        s.property_update(
            est.id.clone(),
            UpdatePropertyInput {
                name: Some("Hours".into()),
                config: None,
                default_value: None
            }
        )
    );
    logged!(
        s,
        "property",
        "property_reorder",
        s.property_reorder(est.id.clone(), Placement::Start)
    );
    let low = logged!(
        s,
        "property_option",
        "option_create",
        s.option_create(
            prio.id.clone(),
            NewOptionSpec {
                label: "Low".into(),
                color_key: "indigo".into()
            },
            Placement::End
        )
    );
    logged!(
        s,
        "property_option",
        "option_update",
        s.option_update(
            low.id.clone(),
            UpdateOptionInput {
                label: Some("Lower".into()),
                color_key: None
            }
        )
    );
    logged!(
        s,
        "property_option",
        "option_reorder",
        s.option_reorder(low.id.clone(), Placement::Start)
    );
    logged!(
        s,
        "board_property",
        "board_property_set",
        s.board_property_set(SetBoardPropertyInput {
            board_id: b.id.clone(),
            property_id: prio.id.clone(),
            show_on_card: None,
            show_in_list: None,
        })
    );
    logged!(
        s,
        "board_property",
        "board_property_set (flags)",
        s.board_property_set(SetBoardPropertyInput {
            board_id: b.id.clone(),
            property_id: prio.id.clone(),
            show_on_card: Some(false),
            show_in_list: None,
        })
    );
    logged!(
        s,
        "board_property",
        "board_property_set (second)",
        s.board_property_set(SetBoardPropertyInput {
            board_id: b.id.clone(),
            property_id: est.id.clone(),
            show_on_card: None,
            show_in_list: None,
        })
    );
    logged!(
        s,
        "board_property",
        "board_property_reorder",
        s.board_property_reorder(b.id.clone(), est.id.clone(), Placement::Start)
    );
    logged!(
        s,
        "board_property",
        "board_property_remove",
        s.board_property_remove(b.id.clone(), est.id.clone())
    );
    logged!(
        s,
        "property_value",
        "property_value_set",
        s.property_value_set(tid.clone(), prio.id.clone(), json!(low.id))
    );
    logged!(
        s,
        "property_value",
        "property_value_set (clear)",
        s.property_value_set(tid.clone(), prio.id.clone(), serde_json::Value::Null)
    );
    logged!(
        s,
        "property_value",
        "property_value_set (again)",
        s.property_value_set(tid.clone(), prio.id.clone(), json!(low.id))
    );
    logged!(
        s,
        "property_option",
        "option_delete",
        s.option_delete(low.id.clone())
    );
    logged!(
        s,
        "property",
        "property_set_archived",
        s.property_set_archived(est.id.clone(), true)
    );
    // Deleting purges the property's rows, so the count may fall: check the newest.
    s.property_delete(est.id.clone()).await.unwrap();
    let (entity, action, _) = newest(&s).await;
    assert_eq!((entity.as_str(), action.as_str()), ("property", "deleted"));

    // Checklist and comments
    let item = logged!(
        s,
        "checklist_item",
        "checklist_add",
        s.checklist_add(tid.clone(), None, "Step".into(), Placement::End)
    );
    let child = logged!(
        s,
        "checklist_item",
        "checklist_add (child)",
        s.checklist_add(
            tid.clone(),
            Some(item.id.clone()),
            "Sub".into(),
            Placement::End
        )
    );
    logged!(
        s,
        "checklist_item",
        "checklist_update_text",
        s.checklist_update_text(item.id.clone(), "Step 1".into())
    );
    logged!(
        s,
        "checklist_item",
        "checklist_toggle",
        s.checklist_toggle(item.id.clone(), true)
    );
    logged!(
        s,
        "checklist_item",
        "checklist_move",
        s.checklist_move(child.id.clone(), None, Placement::Start)
    );
    logged!(
        s,
        "checklist_item",
        "checklist_delete",
        s.checklist_delete(child.id.clone())
    );
    let comment = logged!(
        s,
        "comment",
        "comment_add",
        s.comment_add(tid.clone(), "Hello".into())
    );
    logged!(
        s,
        "comment",
        "comment_update",
        s.comment_update(comment.id.clone(), "Hello!".into())
    );
    logged!(
        s,
        "comment",
        "comment_delete",
        s.comment_delete(comment.id.clone())
    );

    // Meetings
    let m = logged!(
        s,
        "meeting",
        "meeting_create",
        s.meeting_create(CreateMeetingInput {
            title: None,
            language: "sv".into(),
        })
    );
    logged!(
        s,
        "meeting",
        "meeting_update",
        s.meeting_update(
            m.id.clone(),
            UpdateMeetingInput {
                notes_md: Some("Notes".into()),
                ..Default::default()
            }
        )
    );
    logged!(
        s,
        "meeting",
        "segment_append",
        s.segment_append(
            m.id.clone(),
            NewSegment {
                channel: Channel::Mic,
                pass: Pass::Live,
                start_ms: 0,
                end_ms: 10,
                text: "hej".into(),
            }
        )
    );
    logged!(
        s,
        "meeting",
        "meeting_set_state",
        s.meeting_set_state(m.id.clone(), MeetingStatus::Waiting, None)
    );
    logged!(s, "meeting", "meeting_end", s.meeting_end(m.id.clone()));
    logged!(
        s,
        "meeting",
        "transcript_replace",
        s.transcript_replace(
            m.id.clone(),
            vec![FineSegment {
                channel: Channel::System,
                speaker: Some(1),
                start_ms: 0,
                end_ms: 10,
                text: "hej".into(),
            }]
        )
    );
    let speaker = s.meeting_get(m.id.clone()).await.unwrap().speakers[1].clone();
    logged!(
        s,
        "meeting",
        "speaker_assign",
        s.speaker_assign(speaker.id, Some(anna.id.clone()))
    );
    // Decisions, questions and suggestions
    let quote = |text: &str| Quote {
        text: text.into(),
        source: QuoteSource::Notes,
        segment_id: None,
        speaker_id: None,
        start_ms: None,
        end_ms: None,
        note_line: Some(1),
    };
    let new_suggestion = |title: &str| NewSuggestion {
        title: title.into(),
        description_md: None,
        assignee_person_id: None,
        assignee_speaker_id: None,
        due_at: None,
        board_id: Some(b2.id.clone()),
        quote: quote(title),
    };
    logged!(
        s,
        "meeting",
        "meeting_analysis_failed",
        s.meeting_analysis_failed(m.id.clone(), "boom".into())
    );
    logged!(
        s,
        "meeting",
        "meeting_apply_analysis",
        s.meeting_apply_analysis(
            m.id.clone(),
            Analysis {
                summary: "S".into(),
                items: vec![NewItem {
                    kind: ItemKind::Decision,
                    text: "D".into(),
                    quote: quote("D"),
                }],
                suggestions: vec![
                    new_suggestion("alpha"),
                    new_suggestion("beta"),
                    new_suggestion("gamma"),
                    new_suggestion("delta"),
                ],
            }
        )
    );
    let pending = s.suggestions_list(Some(m.id.clone())).await.unwrap();
    logged!(
        s,
        "suggestion",
        "suggestion_update",
        s.suggestion_update(
            pending[0].id.clone(),
            UpdateSuggestionInput {
                title: Some("alpha 2".into()),
                ..Default::default()
            }
        )
    );
    logged!(
        s,
        "suggestion",
        "suggestion_accept",
        s.suggestion_accept(pending[0].id.clone())
    );
    logged!(
        s,
        "suggestion",
        "suggestion_dismiss",
        s.suggestion_dismiss(pending[1].id.clone())
    );
    logged!(
        s,
        "suggestion",
        "suggestion_restore",
        s.suggestion_restore(pending[1].id.clone())
    );
    logged!(
        s,
        "suggestion",
        "suggestions_accept_all",
        s.suggestions_accept_all(m.id.clone())
    );
    // Deleting a meeting purges its own rows, so the log may shrink: what is left of
    // the meeting is the one "deleted" row.
    s.meeting_delete(m.id.clone())
        .await
        .expect("meeting_delete");
    let left: Vec<(String, String)> =
        sqlx::query_as("SELECT entity_type, action FROM activity_log WHERE entity_id = ?")
            .bind(&m.id)
            .fetch_all(s.pool())
            .await
            .unwrap();
    assert_eq!(left, [("meeting".to_string(), "deleted".to_string())]);

    // Destructive steps last
    logged!(
        s,
        "column",
        "column_delete",
        s.column_delete(extra.id.clone(), None)
    );
    logged!(
        s,
        "person",
        "person_delete",
        s.person_delete(anna.id.clone())
    );

    // Task-scoped entries are queryable per task, newest first.
    let history = s.activity_for_task(tid.clone(), None).await.unwrap();
    assert!(history.len() > 15);
    assert!(history
        .iter()
        .all(|e| e.task_id.as_deref() == Some(tid.as_str())));
    assert!(history
        .windows(2)
        .all(|w| w[0].created_at >= w[1].created_at));
    // Deleting Anna unassigned the task, logged on the task itself.
    assert!(history
        .iter()
        .any(|e| e.payload["reason"] == "person_deleted"));
}

#[tokio::test]
async fn failed_mutations_leave_no_activity() {
    let s = store().await;
    let (b, cols) = board(&s, "B").await;
    task(&s, "T", vec![on(&b, Some(&cols[0]))]).await;
    let before = count(&s).await;
    assert!(s.column_delete(cols[0].id.clone(), None).await.is_err());
    assert!(s
        .task_create(CreateTaskInput {
            title: " ".into(),
            ..Default::default()
        })
        .await
        .is_err());
    assert!(s
        .task_create(CreateTaskInput {
            title: "ok".into(),
            boards: vec![on(&b, None), on(&b, None)],
            ..Default::default()
        })
        .await
        .is_err());
    assert_eq!(
        count(&s).await,
        before,
        "a failed mutation must roll back its log entries"
    );
    // ...and the partially created task from the last call was rolled back too.
    assert_eq!(s.tasks_list(TaskFilter::default()).await.unwrap().len(), 1);
}

#[tokio::test]
async fn no_op_updates_do_not_log() {
    let s = store().await;
    let (b, _) = board(&s, "B").await;
    let before = count(&s).await;
    s.board_update(
        b.id.clone(),
        UpdateBoardInput {
            name: Some("B".into()),
            color_key: None,
        },
    )
    .await
    .unwrap();
    s.board_set_archived(b.id.clone(), false).await.unwrap();
    assert_eq!(count(&s).await, before);
}
