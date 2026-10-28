//! Phase 2 meetings: decisions, open questions and suggestions.

mod common;

use clueless_core::model::*;
use clueless_core::Store;
use common::*;

async fn meeting(s: &Store) -> Meeting {
    s.meeting_create(CreateMeetingInput {
        title: Some("Möte".into()),
        language: "sv".into(),
    })
    .await
    .unwrap()
}

fn quote(text: &str, start_ms: i64) -> Quote {
    Quote {
        text: text.into(),
        source: QuoteSource::Transcript,
        segment_id: None,
        speaker_id: None,
        start_ms: Some(start_ms),
        end_ms: Some(start_ms + 1000),
        note_line: None,
    }
}

fn suggestion(title: &str, board: Option<&Board>, q: Quote) -> NewSuggestion {
    NewSuggestion {
        title: title.into(),
        description_md: None,
        assignee_person_id: None,
        assignee_speaker_id: None,
        due_at: None,
        board_id: board.map(|b| b.id.clone()),
        quote: q,
    }
}

fn analysis(suggestions: Vec<NewSuggestion>) -> Analysis {
    Analysis {
        summary: "Sammanfattning".into(),
        items: vec![],
        suggestions,
    }
}

async fn pending(s: &Store, meeting_id: &str) -> Vec<Suggestion> {
    s.suggestions_list(Some(meeting_id.into())).await.unwrap()
}

#[tokio::test]
async fn apply_replaces_pending_but_keeps_handled() {
    let s = store().await;
    let m = meeting(&s).await;
    s.meeting_analysis_failed(m.id.clone(), "boom".into())
        .await
        .unwrap();
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![
            suggestion("S1", None, quote("vi skickar offerten", 1000)),
            suggestion("S2", None, quote("jag bokar lokalen", 2000)),
        ]),
    )
    .await
    .unwrap();
    let d = s.meeting_get(m.id.clone()).await.unwrap();
    assert_eq!(d.meeting.summary.as_deref(), Some("Sammanfattning"));
    assert_eq!(d.meeting.analysis_error, None);
    assert_eq!(d.pending_suggestions, 2);

    let first = pending(&s, &m.id).await;
    let s1 = first.iter().find(|x| x.title == "S1").unwrap().clone();
    let s2 = first.iter().find(|x| x.title == "S2").unwrap().clone();
    let (b, _) = board(&s, "B").await;
    s.suggestion_update(
        s1.id.clone(),
        UpdateSuggestionInput {
            board_id: Some(Some(b.id.clone())),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    s.suggestion_accept(s1.id.clone()).await.unwrap();
    s.suggestion_dismiss(s2.id.clone()).await.unwrap();

    // The re-run: s1' contains s1's quote, s3 is new.
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "Ny".into(),
            items: vec![],
            suggestions: vec![
                suggestion("S1b", None, quote("Ja, vi skickar offerten i morgon", 1000)),
                suggestion("S3", None, quote("jag ringer kunden", 3000)),
            ],
        },
    )
    .await
    .unwrap();
    let titles: Vec<_> = pending(&s, &m.id)
        .await
        .into_iter()
        .map(|x| x.title)
        .collect();
    assert_eq!(titles, ["S3"]);
    let status: Vec<(String, SuggestionStatus)> =
        sqlx::query_as("SELECT title, status FROM suggestions ORDER BY rowid")
            .fetch_all(s.pool())
            .await
            .unwrap();
    assert_eq!(status.len(), 3, "accepted and dismissed rows stay");
    assert_eq!(status[0].1, SuggestionStatus::Accepted);
    assert_eq!(status[1].1, SuggestionStatus::Dismissed);
    let d = s.meeting_get(m.id).await.unwrap();
    assert_eq!(d.meeting.summary.as_deref(), Some("Ny"));
    assert_eq!(d.pending_suggestions, 1);
}

#[tokio::test]
async fn overlap_needs_the_same_source() {
    let s = store().await;
    let m = meeting(&s).await;
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![suggestion("A", None, quote("skicka offerten", 0))]),
    )
    .await
    .unwrap();
    let id = pending(&s, &m.id).await[0].id.clone();
    s.suggestion_dismiss(id).await.unwrap();
    let mut notes = quote("skicka offerten", 0);
    notes.source = QuoteSource::Notes;
    notes.start_ms = None;
    notes.end_ms = None;
    notes.note_line = Some(1);
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![
            suggestion("same source", None, quote("Skicka offerten!", 0)),
            suggestion("other source", None, notes),
        ]),
    )
    .await
    .unwrap();
    let titles: Vec<_> = pending(&s, &m.id)
        .await
        .into_iter()
        .map(|x| x.title)
        .collect();
    assert_eq!(titles, ["other source"]);
}

#[tokio::test]
async fn items_are_stored_in_order_and_replaced() {
    let s = store().await;
    let m = meeting(&s).await;
    let item = |kind, text: &str| NewItem {
        kind,
        text: text.into(),
        quote: quote(text, 0),
    };
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "x".into(),
            items: vec![
                item(ItemKind::Question, "Vem bjuder in?"),
                item(ItemKind::Decision, "Vi kör på tisdag"),
            ],
            suggestions: vec![],
        },
    )
    .await
    .unwrap();
    let d = s.meeting_get(m.id.clone()).await.unwrap();
    let got: Vec<_> = d
        .items
        .iter()
        .map(|i| (i.kind, i.text.as_str(), i.position))
        .collect();
    assert_eq!(
        got,
        [
            (ItemKind::Question, "Vem bjuder in?", 0),
            (ItemKind::Decision, "Vi kör på tisdag", 1)
        ]
    );
    assert_eq!(d.items[1].quote.text, "Vi kör på tisdag");
    s.meeting_apply_analysis(m.id.clone(), analysis(vec![]))
        .await
        .unwrap();
    assert!(s.meeting_get(m.id).await.unwrap().items.is_empty());
}

#[tokio::test]
async fn accept_creates_task_with_source() {
    let s = store().await;
    let m = meeting(&s).await;
    let (b, cols) = board(&s, "B").await;
    let anna = s
        .person_create(PersonInput {
            display_name: "Anna".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    let mut new = suggestion(
        "Skicka offert",
        Some(&b),
        quote("jag skickar offerten", 4200),
    );
    new.description_md = Some("Till kunden".into());
    new.assignee_person_id = Some(anna.id.clone());
    new.due_at = Some("2026-11-02".into());
    s.meeting_apply_analysis(m.id.clone(), analysis(vec![new]))
        .await
        .unwrap();
    let sug = pending(&s, &m.id).await.remove(0);

    let t = s.suggestion_accept(sug.id.clone()).await.unwrap();
    assert_eq!(t.task.title, "Skicka offert");
    assert_eq!(t.task.description_md, "Till kunden");
    assert_eq!(t.task.assignee_person_id.as_deref(), Some(anna.id.as_str()));
    assert_eq!(t.task.due_at.as_deref(), Some("2026-11-02"));
    assert!(!t.task.due_has_time);
    assert_eq!(t.task.source_meeting_id.as_deref(), Some(m.id.as_str()));
    assert_eq!(t.task.source_quote.as_deref(), Some("jag skickar offerten"));
    assert_eq!(t.task.source_start_ms, Some(4200));
    assert_eq!(t.task.source_end_ms, Some(5200));
    assert_eq!(t.memberships.len(), 1);
    assert_eq!(t.memberships[0].board_id, b.id);
    assert_eq!(t.memberships[0].column_id, cols[0].id);

    let saved: (SuggestionStatus, Option<String>) =
        sqlx::query_as("SELECT status, task_id FROM suggestions WHERE id = ?")
            .bind(&sug.id)
            .fetch_one(s.pool())
            .await
            .unwrap();
    assert_eq!(saved, (SuggestionStatus::Accepted, Some(t.task.id.clone())));
    assert!(pending(&s, &m.id).await.is_empty());
    assert_eq!(s.inbox_count().await.unwrap(), 0);
}

#[tokio::test]
async fn accept_without_board_fails() {
    let s = store().await;
    let m = meeting(&s).await;
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![suggestion("A", None, quote("q", 0))]),
    )
    .await
    .unwrap();
    let sug = pending(&s, &m.id).await.remove(0);
    let err = s.suggestion_accept(sug.id).await.unwrap_err();
    assert_eq!(err.code(), "board_required");
    assert_eq!(s.tasks_list(TaskFilter::default()).await.unwrap().len(), 0);
}

#[tokio::test]
async fn accept_all_skips_boardless() {
    let s = store().await;
    let m = meeting(&s).await;
    let (b, _) = board(&s, "B").await;
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![
            suggestion("with", Some(&b), quote("första", 1000)),
            suggestion("without", None, quote("andra", 2000)),
            suggestion("also with", Some(&b), quote("tredje", 3000)),
        ]),
    )
    .await
    .unwrap();
    let tasks = s.suggestions_accept_all(m.id.clone()).await.unwrap();
    let titles: Vec<_> = tasks.iter().map(|t| t.task.title.as_str()).collect();
    assert_eq!(titles, ["with", "also with"]);
    let left = pending(&s, &m.id).await;
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].title, "without");
}

#[tokio::test]
async fn naming_speaker_fills_pending_assignee_only() {
    let s = store().await;
    let m = meeting(&s).await;
    let (b, _) = board(&s, "B").await;
    s.transcript_replace(
        m.id.clone(),
        vec![FineSegment {
            channel: Channel::System,
            speaker: Some(1),
            start_ms: 0,
            end_ms: 500,
            text: "jag tar det".into(),
        }],
    )
    .await
    .unwrap();
    let speaker = s.meeting_get(m.id.clone()).await.unwrap().speakers[1].clone();
    let mut a = suggestion("pending", Some(&b), quote("jag tar det", 0));
    a.assignee_speaker_id = Some(speaker.id.clone());
    let mut b2 = suggestion("accepted", Some(&b), quote("jag fixar det", 1000));
    b2.assignee_speaker_id = Some(speaker.id.clone());
    let mut c = suggestion("manual", Some(&b), quote("jag ringer", 2000));
    c.assignee_speaker_id = Some(speaker.id.clone());
    s.meeting_apply_analysis(m.id.clone(), analysis(vec![a, b2, c]))
        .await
        .unwrap();
    let all = pending(&s, &m.id).await;
    let id_of = |t: &str| all.iter().find(|x| x.title == t).unwrap().id.clone();
    let accepted = s.suggestion_accept(id_of("accepted")).await.unwrap();
    let me = s.person_get_me().await.unwrap();
    s.suggestion_update(
        id_of("manual"),
        UpdateSuggestionInput {
            assignee_person_id: Some(Some(me.id.clone())),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    let anna = s
        .person_create(PersonInput {
            display_name: "Anna".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    s.speaker_assign(speaker.id, Some(anna.id.clone()))
        .await
        .unwrap();

    let all = pending(&s, &m.id).await;
    let by = |t: &str| all.iter().find(|x| x.title == t).unwrap();
    assert_eq!(
        by("pending").assignee_person_id.as_deref(),
        Some(anna.id.as_str())
    );
    assert_eq!(
        by("manual").assignee_person_id.as_deref(),
        Some(me.id.as_str())
    );
    let task = s.task_get(accepted.task.id).await.unwrap();
    assert_eq!(task.task.assignee_person_id, None);
}

#[tokio::test]
async fn delete_meeting_keeps_accepted_tasks() {
    let s = store().await;
    let m = meeting(&s).await;
    let (b, _) = board(&s, "B").await;
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "x".into(),
            items: vec![NewItem {
                kind: ItemKind::Decision,
                text: "beslut".into(),
                quote: quote("beslut", 0),
            }],
            suggestions: vec![
                suggestion("keep", Some(&b), quote("a", 0)),
                suggestion("drop", Some(&b), quote("b", 1000)),
            ],
        },
    )
    .await
    .unwrap();
    let keep = pending(&s, &m.id)
        .await
        .into_iter()
        .find(|x| x.title == "keep")
        .unwrap();
    let task = s.suggestion_accept(keep.id).await.unwrap();
    s.meeting_delete(m.id).await.unwrap();
    let task = s.task_get(task.task.id).await.unwrap();
    assert_eq!(task.task.source_meeting_id, None);
    assert_eq!(task.task.source_quote.as_deref(), Some("a"));
    for table in ["suggestions", "meeting_items"] {
        let n: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM {table}"))
            .fetch_one(s.pool())
            .await
            .unwrap();
        assert_eq!(n, 0, "{table}");
    }
    assert_eq!(s.inbox_count().await.unwrap(), 0);
}

#[tokio::test]
async fn inbox_count_counts_pending() {
    let s = store().await;
    let a = meeting(&s).await;
    let b = meeting(&s).await;
    assert_eq!(s.inbox_count().await.unwrap(), 0);
    s.meeting_apply_analysis(
        a.id.clone(),
        analysis(vec![
            suggestion("1", None, quote("a", 0)),
            suggestion("2", None, quote("b", 1000)),
        ]),
    )
    .await
    .unwrap();
    s.meeting_apply_analysis(
        b.id.clone(),
        analysis(vec![suggestion("3", None, quote("c", 0))]),
    )
    .await
    .unwrap();
    assert_eq!(s.inbox_count().await.unwrap(), 3);
    let first = pending(&s, &a.id).await.remove(0);
    s.suggestion_dismiss(first.id).await.unwrap();
    assert_eq!(s.inbox_count().await.unwrap(), 2);
    let summary = s.meetings_list().await.unwrap();
    let count = |id: &str| {
        summary
            .iter()
            .find(|m| m.id == id)
            .unwrap()
            .pending_suggestions
    };
    assert_eq!(count(&a.id), 1);
    assert_eq!(count(&b.id), 1);
}

#[tokio::test]
async fn list_orders_newest_meeting_then_quote_time() {
    let s = store().await;
    let old = meeting(&s).await;
    // started_at has millisecond resolution; make sure the second meeting is newer.
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let new = meeting(&s).await;
    let mut notes = quote("n", 0);
    notes.source = QuoteSource::Notes;
    notes.start_ms = None;
    notes.end_ms = None;
    s.meeting_apply_analysis(
        old.id.clone(),
        analysis(vec![suggestion("old", None, quote("o", 0))]),
    )
    .await
    .unwrap();
    s.meeting_apply_analysis(
        new.id.clone(),
        analysis(vec![
            suggestion("notes", None, notes),
            suggestion("late", None, quote("l", 9000)),
            suggestion("early", None, quote("e", 1000)),
        ]),
    )
    .await
    .unwrap();
    let titles: Vec<_> = s
        .suggestions_list(None)
        .await
        .unwrap()
        .into_iter()
        .map(|x| x.title)
        .collect();
    assert_eq!(titles, ["early", "late", "notes", "old"]);
}

#[tokio::test]
async fn update_validates_and_edits() {
    let s = store().await;
    let m = meeting(&s).await;
    let (b, _) = board(&s, "B").await;
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![suggestion("A", None, quote("q", 0))]),
    )
    .await
    .unwrap();
    let id = pending(&s, &m.id).await.remove(0).id;
    let code = |r: clueless_core::Result<Suggestion>| r.unwrap_err().code();
    let patch = |f: fn(&mut UpdateSuggestionInput)| {
        let mut p = UpdateSuggestionInput::default();
        f(&mut p);
        p
    };
    assert_eq!(
        code(
            s.suggestion_update(id.clone(), patch(|p| p.title = Some(" ".into())))
                .await
        ),
        "title_required"
    );
    assert_eq!(
        code(
            s.suggestion_update(
                id.clone(),
                patch(|p| p.due_at = Some(Some("2026-11-02T10:00:00Z".into())))
            )
            .await
        ),
        "invalid_due"
    );
    assert_eq!(
        code(
            s.suggestion_update(
                id.clone(),
                patch(|p| p.assignee_person_id = Some(Some("nope".into())))
            )
            .await
        ),
        "not_found"
    );
    assert_eq!(
        code(
            s.suggestion_update(
                id.clone(),
                patch(|p| p.board_id = Some(Some("nope".into())))
            )
            .await
        ),
        "not_found"
    );
    s.board_set_archived(b.id.clone(), true).await.unwrap();
    let archived = UpdateSuggestionInput {
        board_id: Some(Some(b.id.clone())),
        ..Default::default()
    };
    assert_eq!(
        code(s.suggestion_update(id.clone(), archived).await),
        "board_archived"
    );
    s.board_set_archived(b.id.clone(), false).await.unwrap();

    let saved = s
        .suggestion_update(
            id.clone(),
            UpdateSuggestionInput {
                title: Some(" Ny titel ".into()),
                description_md: Some(Some("d".into())),
                due_at: Some(Some("2026-11-02".into())),
                board_id: Some(Some(b.id.clone())),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(saved.title, "Ny titel");
    assert_eq!(saved.description_md.as_deref(), Some("d"));
    assert_eq!(saved.due_at.as_deref(), Some("2026-11-02"));
    assert_eq!(saved.board_id.as_deref(), Some(b.id.as_str()));
    let cleared = s
        .suggestion_update(
            id,
            UpdateSuggestionInput {
                due_at: Some(None),
                board_id: Some(None),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(cleared.due_at, None);
    assert_eq!(cleared.board_id, None);
}

#[tokio::test]
async fn handled_suggestions_cannot_change() {
    let s = store().await;
    let m = meeting(&s).await;
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![suggestion("A", None, quote("q", 0))]),
    )
    .await
    .unwrap();
    let id = pending(&s, &m.id).await.remove(0).id;
    s.suggestion_dismiss(id.clone()).await.unwrap();
    let not_pending = |r: clueless_core::Result<()>| r.unwrap_err().code();
    assert_eq!(
        not_pending(s.suggestion_dismiss(id.clone()).await),
        "suggestion_not_pending"
    );
    assert_eq!(
        not_pending(s.suggestion_accept(id.clone()).await.map(|_| ())),
        "suggestion_not_pending"
    );
    assert_eq!(
        not_pending(
            s.suggestion_update(id, UpdateSuggestionInput::default())
                .await
                .map(|_| ())
        ),
        "suggestion_not_pending"
    );
}

#[tokio::test]
async fn a_dismissal_can_be_undone() {
    let s = store().await;
    let m = meeting(&s).await;
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![suggestion("A", None, quote("q", 0))]),
    )
    .await
    .unwrap();
    let id = pending(&s, &m.id).await.remove(0).id;
    // Pending and accepted suggestions cannot be restored.
    let code = |r: clueless_core::Result<clueless_core::model::Suggestion>| r.unwrap_err().code();
    assert_eq!(
        code(s.suggestion_restore(id.clone()).await),
        "suggestion_not_dismissed"
    );
    s.suggestion_dismiss(id.clone()).await.unwrap();
    assert_eq!(s.inbox_count().await.unwrap(), 0);
    let back = s.suggestion_restore(id.clone()).await.unwrap();
    assert_eq!(back.id, id);
    assert_eq!(back.status, clueless_core::model::SuggestionStatus::Pending);
    assert_eq!(s.inbox_count().await.unwrap(), 1);
    // And it can be dismissed again.
    s.suggestion_dismiss(id).await.unwrap();
}

#[tokio::test]
async fn accept_into_archived_board_fails() {
    let s = store().await;
    let m = meeting(&s).await;
    let (b, _) = board(&s, "B").await;
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![suggestion("A", Some(&b), quote("q", 0))]),
    )
    .await
    .unwrap();
    s.board_set_archived(b.id.clone(), true).await.unwrap();
    let id = pending(&s, &m.id).await.remove(0).id;
    let err = s.suggestion_accept(id).await.unwrap_err();
    assert_eq!(err.code(), "board_archived");
    assert_eq!(s.inbox_count().await.unwrap(), 1);
    // Accept all leaves it pending instead of failing the whole batch.
    assert!(s.suggestions_accept_all(m.id).await.unwrap().is_empty());
}

#[tokio::test]
async fn analysis_failure_is_recorded_and_cleared() {
    let s = store().await;
    let m = meeting(&s).await;
    s.meeting_analysis_failed(m.id.clone(), "model missing".into())
        .await
        .unwrap();
    let d = s.meeting_get(m.id.clone()).await.unwrap();
    assert_eq!(d.meeting.analysis_error.as_deref(), Some("model missing"));
    s.meeting_apply_analysis(m.id.clone(), analysis(vec![]))
        .await
        .unwrap();
    assert_eq!(
        s.meeting_get(m.id).await.unwrap().meeting.analysis_error,
        None
    );
}

#[tokio::test]
async fn overlap_suppression_respects_word_boundaries() {
    let s = store().await;
    let m = meeting(&s).await;
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![suggestion("old", None, quote("klart", 0))]),
    )
    .await
    .unwrap();
    let id = pending(&s, &m.id).await.remove(0).id;
    s.suggestion_dismiss(id).await.unwrap();
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![
            suggestion(
                "inside a word",
                None,
                quote("vi fick klartecken från region skåne igår", 1000),
            ),
            suggestion("whole word", None, quote("då är det klart nu", 2000)),
        ]),
    )
    .await
    .unwrap();
    let titles: Vec<_> = pending(&s, &m.id)
        .await
        .into_iter()
        .map(|x| x.title)
        .collect();
    assert_eq!(titles, ["inside a word"]);
}

#[tokio::test]
async fn apply_analysis_sanitizes_bad_fields() {
    let s = store().await;
    let m = meeting(&s).await;
    let mut bad = suggestion("bad refs", Some(&board(&s, "B").await.0), quote("q", 0));
    bad.due_at = Some("nästa vecka".into());
    bad.assignee_person_id = Some("no-such-person".into());
    bad.assignee_speaker_id = Some("no-such-speaker".into());
    bad.quote.segment_id = Some("no-such-segment".into());
    let mut no_board = suggestion("bad board", None, quote("r", 1000));
    no_board.board_id = Some("no-such-board".into());
    no_board.due_at = Some("2026-11-02".into());
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![
            bad,
            no_board,
            suggestion("  ", None, quote("blank", 2000)),
            suggestion("", None, quote("empty", 3000)),
        ]),
    )
    .await
    .unwrap();
    let got = pending(&s, &m.id).await;
    assert_eq!(got.len(), 2, "blank titles are skipped, not fatal");
    assert_eq!(got[0].title, "bad refs");
    assert!(got[0].board_id.is_some());
    assert_eq!(got[0].due_at, None);
    assert_eq!(got[0].assignee_person_id, None);
    assert_eq!(got[0].assignee_speaker_id, None);
    assert_eq!(got[0].quote.segment_id, None);
    assert_eq!(got[1].board_id, None);
    assert_eq!(got[1].due_at.as_deref(), Some("2026-11-02"));
    let payload: String = sqlx::query_scalar(
        "SELECT payload_json FROM activity_log WHERE action = 'analysis_applied' ORDER BY rowid DESC LIMIT 1",
    )
    .fetch_one(s.pool())
    .await
    .unwrap();
    assert!(payload.contains("\"skipped\":2"), "{payload}");
}

/// A meeting with one system speaker ("Talare 1") and a person to name them.
async fn meeting_with_speaker(s: &Store) -> (Meeting, MeetingSpeaker, Person) {
    let m = meeting(s).await;
    s.transcript_replace(
        m.id.clone(),
        vec![FineSegment {
            channel: Channel::System,
            speaker: Some(1),
            start_ms: 0,
            end_ms: 500,
            text: "jag tar det".into(),
        }],
    )
    .await
    .unwrap();
    let speaker = s.meeting_get(m.id.clone()).await.unwrap().speakers[1].clone();
    let anna = s
        .person_create(PersonInput {
            display_name: "Anna".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    (m, speaker, anna)
}

#[tokio::test]
async fn speaker_named_during_the_analysis_is_applied() {
    let s = store().await;
    let (m, speaker, anna) = meeting_with_speaker(&s).await;
    // The analysis read the speaker unnamed; the user names them before it is stored.
    let mut new = suggestion("Ta det", None, quote("jag tar det", 0));
    new.assignee_speaker_id = Some(speaker.id.clone());
    s.speaker_assign(speaker.id.clone(), Some(anna.id.clone()))
        .await
        .unwrap();
    s.meeting_apply_analysis(m.id.clone(), analysis(vec![new]))
        .await
        .unwrap();
    let got = pending(&s, &m.id).await.remove(0);
    assert_eq!(got.assignee_person_id.as_deref(), Some(anna.id.as_str()));
    assert_eq!(
        got.assignee_speaker_id.as_deref(),
        Some(speaker.id.as_str())
    );
}

#[tokio::test]
async fn renaming_a_speaker_moves_its_suggestions() {
    let s = store().await;
    let (m, speaker, anna) = meeting_with_speaker(&s).await;
    let bertil = s
        .person_create(PersonInput {
            display_name: "Bertil".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    // Filled from the named speaker: both the person and the speaker are set.
    let mut named = suggestion("named", None, quote("jag tar det", 0));
    named.assignee_person_id = Some(anna.id.clone());
    named.assignee_speaker_id = Some(speaker.id.clone());
    let mut picked = suggestion("picked", None, quote("jag fixar det", 1000));
    picked.assignee_speaker_id = Some(speaker.id.clone());
    s.meeting_apply_analysis(m.id.clone(), analysis(vec![named, picked]))
        .await
        .unwrap();
    let id_of = |all: &[Suggestion], t: &str| all.iter().find(|x| x.title == t).unwrap().clone();
    let picked = id_of(&pending(&s, &m.id).await, "picked");
    let me = s.person_get_me().await.unwrap();
    let edited = s
        .suggestion_update(
            picked.id.clone(),
            UpdateSuggestionInput {
                assignee_person_id: Some(Some(me.id.clone())),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(edited.assignee_speaker_id, None, "picked by hand");

    let assignee = |all: &[Suggestion], t: &str| id_of(all, t).assignee_person_id;
    s.speaker_assign(speaker.id.clone(), Some(bertil.id.clone()))
        .await
        .unwrap();
    let all = pending(&s, &m.id).await;
    assert_eq!(assignee(&all, "named"), Some(bertil.id.clone()));
    assert_eq!(assignee(&all, "picked"), Some(me.id.clone()));
    s.speaker_assign(speaker.id.clone(), None).await.unwrap();
    let all = pending(&s, &m.id).await;
    assert_eq!(assignee(&all, "named"), None, "unnamed again");
    assert_eq!(assignee(&all, "picked"), Some(me.id));
}

#[tokio::test]
async fn accept_all_skips_boards_without_columns() {
    let s = store().await;
    let m = meeting(&s).await;
    let (b, _) = board(&s, "B").await;
    let empty = s
        .board_create(CreateBoardInput {
            name: "Empty".into(),
            color_key: "signal".into(),
            columns: vec![],
            placement: clueless_core::order::Placement::End,
        })
        .await
        .unwrap();
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![
            suggestion("no columns", Some(&empty), quote("första", 1000)),
            suggestion("fine", Some(&b), quote("andra", 2000)),
        ]),
    )
    .await
    .unwrap();
    let tasks = s.suggestions_accept_all(m.id.clone()).await.unwrap();
    let titles: Vec<_> = tasks.iter().map(|t| t.task.title.as_str()).collect();
    assert_eq!(titles, ["fine"]);
    let left = pending(&s, &m.id).await;
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].title, "no columns");
}

#[tokio::test]
async fn deleted_meeting_leaves_no_text_in_the_activity_log() {
    let s = store().await;
    let m = meeting(&s).await;
    s.meeting_update(
        m.id.clone(),
        UpdateMeetingInput {
            title: Some(Some("Hemligt möte".into())),
            notes_md: Some("hemliga anteckningar om lönerna".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    s.meeting_apply_analysis(
        m.id.clone(),
        analysis(vec![suggestion("Ring kunden", None, quote("q", 0))]),
    )
    .await
    .unwrap();
    let id = pending(&s, &m.id).await.remove(0).id;
    s.suggestion_update(
        id,
        UpdateSuggestionInput {
            title: Some("Ring kunden om lönerna".into()),
            description_md: Some(Some("hemlig beskrivning".into())),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    // Notes edits are logged without their text even before the meeting goes.
    let payloads = || async {
        sqlx::query_scalar::<_, String>("SELECT payload_json FROM activity_log")
            .fetch_all(s.pool())
            .await
            .unwrap()
    };
    assert!(
        payloads().await.iter().all(|p| !p.contains("anteckningar")),
        "{:?}",
        payloads().await
    );

    s.meeting_delete(m.id.clone()).await.unwrap();
    for payload in payloads().await {
        for text in ["Hemligt", "anteckningar", "lönerna", "hemlig beskrivning"] {
            assert!(!payload.contains(text), "{text:?} in {payload}");
        }
    }
    let deleted: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM activity_log WHERE entity_id = ? AND action = 'deleted'",
    )
    .bind(&m.id)
    .fetch_one(s.pool())
    .await
    .unwrap();
    assert_eq!(deleted, 1, "the deletion itself is still logged");
}
