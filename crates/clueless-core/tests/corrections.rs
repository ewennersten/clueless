//! Transcript corrections, the word list and the "analysis outdated" flag.

mod common;

use clueless_core::correct::{count_changes, count_word, replace_word, word_change};
use clueless_core::model::*;
use clueless_core::Store;
use common::*;

fn change(from: &str, to: &str) -> WordChange {
    WordChange {
        from: from.into(),
        to: to.into(),
    }
}

#[test]
fn whole_word_matching() {
    assert_eq!(count_word("Ana, Ana. (Ana) Ana:s Anas Banan", "ana"), 4);
    assert_eq!(count_word("Clue less och clue  less", "clue less"), 1);
    assert_eq!(replace_word("Åsa och åsa", "åsa", "Åse"), "Åse och Åse");
    assert_eq!(
        replace_word("Ana, (Ana) Anas", "ana", "Anna"),
        "Anna, (Anna) Anas"
    );
}

#[test]
fn replacement_follows_first_letter_case() {
    assert_eq!(
        replace_word(
            "Exporten tog tid. den långsamma exporten",
            "Exporten",
            "Exportjobbet"
        ),
        "Exportjobbet tog tid. den långsamma exportjobbet"
    );
    // The edit itself raised the case: every occurrence gets it.
    assert_eq!(
        replace_word("Ana sa att ana kommer", "ana", "Anna"),
        "Anna sa att Anna kommer"
    );
    assert_eq!(replace_word("Åsa och åsa", "åsa", "Åse"), "Åse och Åse");
    assert_eq!(replace_word("ana", "ana", "anna"), "anna");
    assert_eq!(replace_word("Ana och ana", "ana", "anna"), "Anna och anna");
    assert_eq!(replace_word("Ana och ana", "Ana", "Anna"), "Anna och anna");
    assert_eq!(replace_word("2a och 2A", "2a", "3b"), "3b och 3b");
    // Mixed case or all caps: as typed for every occurrence.
    assert_eq!(replace_word("sap och Sap", "sap", "SAP"), "SAP och SAP");
    assert_eq!(
        replace_word("Iphone och iphone", "iphone", "iPhone"),
        "iPhone och iPhone"
    );
    assert_eq!(
        replace_word("Kb-whisper och kb whisper", "kb-whisper", "KB-Whisper"),
        "KB-Whisper och kb whisper"
    );
    // A case-only fix leaves the occurrences that are already right.
    assert_eq!(count_changes("Ana och ana", "ana", "Ana"), 1);
    assert_eq!(count_changes("Ana och ana", "ana", "Anna"), 2);
}

#[test]
fn word_change_finds_one_run() {
    assert_eq!(
        word_change("vi pratade med Ana igår", "vi pratade med Anna igår"),
        Some(change("Ana", "Anna"))
    );
    assert_eq!(
        word_change("Clue less är bra", "Clueless är bra"),
        Some(change("Clue less", "Clueless"))
    );
    assert_eq!(word_change("Ana tar Per", "Anna tar Pär"), None);
    assert_eq!(word_change("Ana tar Per", "Ana tar Per"), None);
    assert_eq!(word_change("Ana tar Per", "Ana tar Per."), None);
}

/// A ready meeting with a fine transcript of these lines (one second apart).
async fn ready_meeting(s: &Store, lines: &[&str]) -> (Meeting, Vec<Segment>) {
    let m = s
        .meeting_create(CreateMeetingInput {
            title: Some("Möte".into()),
            language: "sv".into(),
        })
        .await
        .unwrap();
    let fine = lines
        .iter()
        .enumerate()
        .map(|(i, text)| FineSegment {
            channel: Channel::Mic,
            speaker: None,
            start_ms: i as i64 * 1000,
            end_ms: i as i64 * 1000 + 900,
            text: text.to_string(),
        })
        .collect();
    s.transcript_replace(m.id.clone(), fine).await.unwrap();
    s.meeting_set_state(m.id.clone(), MeetingStatus::Ready, None)
        .await
        .unwrap();
    let d = s.meeting_get(m.id).await.unwrap();
    (d.meeting, d.segments)
}

fn quote(segment: &Segment) -> Quote {
    Quote {
        text: segment.text.clone(),
        source: QuoteSource::Transcript,
        segment_id: Some(segment.id.clone()),
        speaker_id: None,
        start_ms: Some(segment.start_ms),
        end_ms: Some(segment.end_ms),
        note_line: None,
    }
}

fn suggestion(title: &str, q: Quote) -> NewSuggestion {
    NewSuggestion {
        title: title.into(),
        description_md: Some(format!("{title}, enligt mötet")),
        assignee_person_id: None,
        assignee_speaker_id: None,
        due_at: None,
        board_id: None,
        quote: q,
    }
}

async fn suggestion_quotes(s: &Store) -> Vec<(String, String)> {
    sqlx::query_as("SELECT title, quote_text FROM suggestions ORDER BY rowid")
        .fetch_all(s.pool())
        .await
        .unwrap()
}

async fn activity_count(s: &Store) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM activity_log")
        .fetch_one(s.pool())
        .await
        .unwrap()
}

#[tokio::test]
async fn correct_segment_rewrites_quotes_and_flags() {
    let s = store().await;
    let (m, segs) = ready_meeting(&s, &["Hej allihop", "Ana tar budgeten"]).await;
    let budget = &segs[1];
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "Ana tar budgeten.".into(),
            items: vec![NewItem {
                kind: ItemKind::Decision,
                text: "Ana äger budgeten".into(),
                quote: quote(budget),
            }],
            suggestions: vec![suggestion("Budget", quote(budget))],
        },
    )
    .await
    .unwrap();
    let id = s.suggestions_list(Some(m.id.clone())).await.unwrap()[0]
        .id
        .clone();
    s.suggestion_dismiss(id).await.unwrap();
    assert!(
        !s.meeting_get(m.id.clone())
            .await
            .unwrap()
            .meeting
            .analysis_outdated
    );

    let before = activity_count(&s).await;
    let fixed = s
        .segment_correct(budget.id.clone(), "  Anna tar budgeten ".into())
        .await
        .unwrap();
    assert_eq!(fixed.segment.text, "Anna tar budgeten");
    assert_eq!(fixed.change, Some(change("Ana", "Anna")));
    assert_eq!(fixed.others, 0);
    assert_eq!(fixed.undo.segments[0].text, "Ana tar budgeten");

    let d = s.meeting_get(m.id.clone()).await.unwrap();
    assert_eq!(d.segments[1].text, "Anna tar budgeten");
    assert_eq!(d.items[0].quote.text, "Anna tar budgeten");
    assert_eq!(
        d.items[0].text, "Ana äger budgeten",
        "the analysis' own words stay"
    );
    assert_eq!(
        suggestion_quotes(&s).await,
        [("Budget".to_string(), "Anna tar budgeten".to_string())]
    );
    assert!(d.meeting.analysis_outdated);
    assert_eq!(activity_count(&s).await, before + 1);
    let action: String =
        sqlx::query_scalar("SELECT action FROM activity_log ORDER BY rowid DESC LIMIT 1")
            .fetch_one(s.pool())
            .await
            .unwrap();
    assert_eq!(action, "transcript_corrected");

    let again = s
        .segment_correct(budget.id.clone(), "Anna tar budgeten".into())
        .await
        .unwrap_err();
    assert_eq!(again.code(), "unchanged");
}

#[tokio::test]
async fn apply_word_everywhere_and_vocabulary() {
    let s = store().await;
    let (m, segs) = ready_meeting(
        &s,
        &["Ana börjar", "Sen pratar Ana", "Ana, ana och Anas bil"],
    )
    .await;
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "x".into(),
            items: vec![],
            suggestions: vec![suggestion("Följ upp", quote(&segs[1]))],
        },
    )
    .await
    .unwrap();
    let fixed = s
        .segment_correct(segs[0].id.clone(), "Anna börjar".into())
        .await
        .unwrap();
    assert_eq!(fixed.others, 3);

    let before = activity_count(&s).await;
    let all = s
        .transcript_apply_word(m.id.clone(), change("Ana", "Anna"), true)
        .await
        .unwrap();
    assert_eq!(activity_count(&s).await, before + 1, "one activity entry");
    assert_eq!(all.segments.len(), 2);
    let texts: Vec<_> = s
        .meeting_get(m.id.clone())
        .await
        .unwrap()
        .segments
        .into_iter()
        .map(|g| g.text)
        .collect();
    assert_eq!(
        texts,
        ["Anna börjar", "Sen pratar Anna", "Anna, anna och Anas bil"]
    );
    assert_eq!(suggestion_quotes(&s).await[0].1, "Sen pratar Anna");
    let words = s.vocabulary_list().await.unwrap();
    assert_eq!(
        words
            .entries
            .iter()
            .map(|e| e.text.as_str())
            .collect::<Vec<_>>(),
        ["Anna"]
    );
    assert!(words.left_out.is_empty());

    // A second correction with the same word doesn't add it twice (nor undo it).
    let second = s
        .transcript_apply_word(m.id.clone(), change("Anna", "anna"), true)
        .await
        .unwrap();
    assert_eq!(second.undo.vocabulary_id, None);
    s.transcript_correction_undo(second.undo).await.unwrap();
    assert_eq!(s.vocabulary_list().await.unwrap().entries.len(), 1);

    let restored = s.transcript_correction_undo(all.undo).await.unwrap();
    assert_eq!(restored.len(), 2);
    let texts: Vec<_> = s
        .meeting_get(m.id.clone())
        .await
        .unwrap()
        .segments
        .into_iter()
        .map(|g| g.text)
        .collect();
    assert_eq!(
        texts,
        ["Anna börjar", "Sen pratar Ana", "Ana, ana och Anas bil"]
    );
    assert_eq!(suggestion_quotes(&s).await[0].1, "Sen pratar Ana");
    assert!(s.vocabulary_list().await.unwrap().entries.is_empty());
    assert!(
        s.meeting_get(m.id.clone())
            .await
            .unwrap()
            .meeting
            .analysis_outdated,
        "the single correction before it still stands"
    );
}

#[tokio::test]
async fn apply_word_that_changes_nothing_writes_no_activity() {
    let s = store().await;
    let (m, _) = ready_meeting(&s, &["Hej alla", "Vi kör"]).await;
    let before = activity_count(&s).await;

    // No segment has the word, nothing to add to the list: nothing happened.
    let none = s
        .transcript_apply_word(m.id.clone(), change("Ana", "Anna"), false)
        .await
        .unwrap();
    assert!(none.segments.is_empty());
    assert_eq!(activity_count(&s).await, before);

    // A new list word with no segment change is still a change.
    let added = s
        .transcript_apply_word(m.id.clone(), change("Ana", "Anna"), true)
        .await
        .unwrap();
    assert!(added.segments.is_empty());
    assert!(added.undo.vocabulary_id.is_some());
    assert_eq!(activity_count(&s).await, before + 1);
}

async fn outdated(s: &Store, meeting_id: &str) -> bool {
    s.meeting_get(meeting_id.into())
        .await
        .unwrap()
        .meeting
        .analysis_outdated
}

fn empty() -> Analysis {
    Analysis {
        summary: "x".into(),
        items: vec![],
        suggestions: vec![],
    }
}

#[tokio::test]
async fn undo_leaves_the_flag_off_when_the_text_is_back() {
    let s = store().await;
    let (m, segs) = ready_meeting(&s, &["Ana tar budgeten", "Per tar resten"]).await;
    s.meeting_apply_analysis(m.id.clone(), empty())
        .await
        .unwrap();

    let one = s
        .segment_correct(segs[0].id.clone(), "Anna tar budgeten".into())
        .await
        .unwrap();
    assert!(outdated(&s, &m.id).await);
    let before = activity_count(&s).await;
    s.transcript_correction_undo(one.undo).await.unwrap();
    assert!(!outdated(&s, &m.id).await, "back to what was analyzed");
    assert_eq!(activity_count(&s).await, before + 1);
    let action: String =
        sqlx::query_scalar("SELECT action FROM activity_log ORDER BY rowid DESC LIMIT 1")
            .fetch_one(s.pool())
            .await
            .unwrap();
    assert_eq!(action, "transcript_correction_undone");

    // Two corrections: undoing only the first leaves the second standing...
    let first = s
        .segment_correct(segs[0].id.clone(), "Anna tar budgeten".into())
        .await
        .unwrap();
    let second = s
        .segment_correct(segs[1].id.clone(), "Pär tar resten".into())
        .await
        .unwrap();
    s.transcript_correction_undo(first.undo.clone())
        .await
        .unwrap();
    assert!(outdated(&s, &m.id).await);
    // ...and undoing the second as well brings the analyzed text back.
    s.transcript_correction_undo(second.undo).await.unwrap();
    assert!(!outdated(&s, &m.id).await);

    // Undo in the order they were made.
    let a = s
        .segment_correct(segs[0].id.clone(), "Anna tar budgeten".into())
        .await
        .unwrap();
    let b = s
        .segment_correct(segs[1].id.clone(), "Pär tar resten".into())
        .await
        .unwrap();
    s.transcript_correction_undo(b.undo).await.unwrap();
    assert!(outdated(&s, &m.id).await);
    s.transcript_correction_undo(a.undo).await.unwrap();
    assert!(!outdated(&s, &m.id).await);

    // A re-run after the correction: the old text is back but the analysis is newer.
    let again = s
        .segment_correct(segs[0].id.clone(), "Anna tar budgeten".into())
        .await
        .unwrap();
    s.meeting_apply_analysis(m.id.clone(), empty())
        .await
        .unwrap();
    assert!(!outdated(&s, &m.id).await);
    s.transcript_correction_undo(again.undo.clone())
        .await
        .unwrap();
    assert!(outdated(&s, &m.id).await);

    s.meeting_set_state(m.id.clone(), MeetingStatus::Processing, None)
        .await
        .unwrap();
    let busy = s.transcript_correction_undo(again.undo).await.unwrap_err();
    assert_eq!(busy.code(), "busy");
}

#[tokio::test]
async fn editing_back_to_the_analyzed_text_clears_the_flag() {
    let s = store().await;
    let (m, segs) = ready_meeting(&s, &["Ana tar budgeten"]).await;
    s.meeting_apply_analysis(m.id.clone(), empty())
        .await
        .unwrap();
    s.segment_correct(segs[0].id.clone(), "Anna tar budgeten".into())
        .await
        .unwrap();
    assert!(outdated(&s, &m.id).await);
    s.segment_correct(segs[0].id.clone(), "Ana tar budgeten".into())
        .await
        .unwrap();
    assert!(!outdated(&s, &m.id).await);

    // The same through "replace everywhere".
    s.transcript_apply_word(m.id.clone(), change("Ana", "Anna"), false)
        .await
        .unwrap();
    assert!(outdated(&s, &m.id).await);
    s.transcript_apply_word(m.id.clone(), change("Anna", "Ana"), false)
        .await
        .unwrap();
    assert!(!outdated(&s, &m.id).await);
}

#[tokio::test]
async fn unknown_analyzed_text_stays_outdated_after_undo() {
    let s = store().await;
    // Never analyzed here (as a meeting analyzed before the text was stored).
    let (m, segs) = ready_meeting(&s, &["Ana tar budgeten"]).await;
    let one = s
        .segment_correct(segs[0].id.clone(), "Anna tar budgeten".into())
        .await
        .unwrap();
    assert!(outdated(&s, &m.id).await);
    s.transcript_correction_undo(one.undo).await.unwrap();
    assert!(outdated(&s, &m.id).await);
}

#[tokio::test]
async fn quotes_stay_verbatim_after_any_line_edit() {
    let s = store().await;
    let (m, segs) =
        ready_meeting(&s, &["Eh vi tar budgeten på fredag", "Budgeten är klar nu"]).await;
    let at = |segment: &Segment, text: &str| Quote {
        text: text.into(),
        ..quote(segment)
    };
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "x".into(),
            items: vec![NewItem {
                kind: ItemKind::Decision,
                text: "Budgeten på fredag".into(),
                quote: at(&segs[0], "Eh vi tar budgeten"),
            }],
            suggestions: vec![
                suggestion("Fredag", at(&segs[0], "Eh vi tar budgeten")),
                suggestion("Klar", at(&segs[1], "Budgeten är klar")),
            ],
        },
    )
    .await
    .unwrap();
    let dismissed = s.suggestions_list(Some(m.id.clone())).await.unwrap()[0]
        .id
        .clone();
    s.suggestion_dismiss(dismissed).await.unwrap();

    // Deleting a filler word is no single-run change: the broken quotes take the line.
    let fixed = s
        .segment_correct(segs[0].id.clone(), "vi tar budgeten på fredag".into())
        .await
        .unwrap();
    assert_eq!(fixed.change, None);
    assert_eq!(fixed.undo.items.len(), 1);
    // Lowering the case: the quote follows exactly.
    let lowered = s
        .segment_correct(segs[1].id.clone(), "budgeten är klar nu".into())
        .await
        .unwrap();
    assert_eq!(lowered.change, Some(change("Budgeten", "budgeten")));

    let d = s.meeting_get(m.id.clone()).await.unwrap();
    assert_eq!(d.items[0].quote.text, "vi tar budgeten på fredag");
    assert_eq!(
        suggestion_quotes(&s).await,
        [
            (
                "Fredag".to_string(),
                "vi tar budgeten på fredag".to_string()
            ),
            ("Klar".to_string(), "budgeten är klar".to_string()),
        ]
    );

    // A re-run proposing the dismissed suggestion again recognises it as handled.
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "y".into(),
            items: vec![],
            suggestions: vec![suggestion(
                "Fredag igen",
                at(&segs[0], "vi tar budgeten på fredag"),
            )],
        },
    )
    .await
    .unwrap();
    assert!(s
        .suggestions_list(Some(m.id))
        .await
        .unwrap()
        .iter()
        .all(|x| x.title != "Fredag igen"));
}

#[tokio::test]
async fn undo_tolerates_missing_rows() {
    let s = store().await;
    let (m, segs) = ready_meeting(&s, &["Ana tar budgeten"]).await;
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "x".into(),
            items: vec![],
            suggestions: vec![
                suggestion("Kvar", quote(&segs[0])),
                suggestion("Avfärdad", quote(&segs[0])),
            ],
        },
    )
    .await
    .unwrap();
    let dismissed = s
        .suggestions_list(Some(m.id.clone()))
        .await
        .unwrap()
        .into_iter()
        .find(|x| x.title == "Avfärdad")
        .unwrap();
    s.suggestion_dismiss(dismissed.id).await.unwrap();
    let fixed = s
        .segment_correct(segs[0].id.clone(), "Anna tar budgeten".into())
        .await
        .unwrap();
    assert_eq!(fixed.undo.suggestions.len(), 2);
    // The re-run deletes the pending suggestion the correction rewrote.
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "y".into(),
            items: vec![],
            suggestions: vec![],
        },
    )
    .await
    .unwrap();
    let restored = s.transcript_correction_undo(fixed.undo).await.unwrap();
    assert_eq!(restored[0].text, "Ana tar budgeten");
    assert_eq!(
        suggestion_quotes(&s).await,
        [("Avfärdad".to_string(), "Ana tar budgeten".to_string())]
    );
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM suggestions")
        .fetch_one(s.pool())
        .await
        .unwrap();
    assert_eq!(count, 1, "the deleted suggestion is not resurrected");
}

#[tokio::test]
async fn correct_refuses_while_processing() {
    let s = store().await;
    let (m, segs) = ready_meeting(&s, &["Ana tar budgeten"]).await;
    let empty = s
        .segment_correct(segs[0].id.clone(), "   ".into())
        .await
        .unwrap_err();
    assert_eq!(empty.code(), "empty_text");
    for blank in [change(" ", "Anna"), change("Ana", "")] {
        let empty = s
            .transcript_apply_word(m.id.clone(), blank, false)
            .await
            .unwrap_err();
        assert_eq!(empty.code(), "empty_text");
    }
    let missing = s
        .segment_correct("missing".into(), "x".into())
        .await
        .unwrap_err();
    assert_eq!(missing.code(), "not_found");
    for status in [
        MeetingStatus::Recording,
        MeetingStatus::Waiting,
        MeetingStatus::Processing,
    ] {
        s.meeting_set_state(m.id.clone(), status, None)
            .await
            .unwrap();
        let busy = s
            .segment_correct(segs[0].id.clone(), "Anna tar budgeten".into())
            .await
            .unwrap_err();
        assert_eq!(busy.code(), "busy");
        let busy = s
            .transcript_apply_word(m.id.clone(), change("Ana", "Anna"), false)
            .await
            .unwrap_err();
        assert_eq!(busy.code(), "busy");
    }
    let d = s.meeting_get(m.id).await.unwrap();
    assert_eq!(d.segments[0].text, "Ana tar budgeten");
}

#[tokio::test]
async fn accepted_task_untouched() {
    let s = store().await;
    let (b, _) = board(&s, "B").await;
    let (m, segs) = ready_meeting(&s, &["Ana tar budgeten"]).await;
    let mut new = suggestion("Ana tar budgeten", quote(&segs[0]));
    new.board_id = Some(b.id.clone());
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "x".into(),
            items: vec![],
            suggestions: vec![new],
        },
    )
    .await
    .unwrap();
    let id = s.suggestions_list(Some(m.id.clone())).await.unwrap()[0]
        .id
        .clone();
    let task = s.suggestion_accept(id).await.unwrap().task;
    s.transcript_apply_word(m.id.clone(), change("Ana", "Anna"), false)
        .await
        .unwrap();
    let after = s.task_get(task.id.clone()).await.unwrap().task;
    assert_eq!(after.title, "Ana tar budgeten");
    assert_eq!(after.description_md, task.description_md);
    assert_eq!(after.updated_at, task.updated_at);
    assert_eq!(suggestion_quotes(&s).await[0].1, "Anna tar budgeten");
}

#[tokio::test]
async fn apply_analysis_clears_outdated() {
    let s = store().await;
    let (m, segs) = ready_meeting(&s, &["Ana tar budgeten"]).await;
    s.segment_correct(segs[0].id.clone(), "Anna tar budgeten".into())
        .await
        .unwrap();
    assert!(
        s.meeting_get(m.id.clone())
            .await
            .unwrap()
            .meeting
            .analysis_outdated
    );
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "x".into(),
            items: vec![],
            suggestions: vec![],
        },
    )
    .await
    .unwrap();
    assert!(!s.meeting_get(m.id).await.unwrap().meeting.analysis_outdated);
}

#[tokio::test]
async fn vocabulary_add_and_delete() {
    let s = store().await;
    let entry = s.vocabulary_add("  Åsa ".into()).await.unwrap();
    assert_eq!(entry.text, "Åsa");
    let dup = s.vocabulary_add("åsa".into()).await.unwrap_err();
    assert_eq!(dup.code(), "duplicate");
    let empty = s.vocabulary_add(" ".into()).await.unwrap_err();
    assert_eq!(empty.code(), "empty_text");
    s.vocabulary_delete(entry.id.clone()).await.unwrap();
    assert!(s.vocabulary_list().await.unwrap().entries.is_empty());
    let gone = s.vocabulary_delete(entry.id).await.unwrap_err();
    assert_eq!(gone.code(), "not_found");
}

#[tokio::test]
async fn vocabulary_list_reports_what_the_prompt_leaves_out() {
    let s = store().await;
    s.person_create(PersonInput {
        display_name: "Björn".into(),
        organization: None,
        email: None,
        aliases: vec!["Bjorn".into()],
        notes: None,
    })
    .await
    .unwrap();
    s.vocabulary_add("Clueless".into()).await.unwrap();
    let me = s.person_get_me().await.unwrap();
    s.person_update(
        me.id,
        PersonInput {
            display_name: me.display_name,
            organization: None,
            email: None,
            aliases: vec!["Elias".into()],
            notes: None,
        },
    )
    .await
    .unwrap();
    let prompt = s.vocabulary_prompt("sv".into()).await.unwrap();
    // The seeded name "Me" is left out, Me's aliases are not.
    assert_eq!(
        prompt.text.as_deref(),
        Some("Ord och namn: Clueless, Elias, Björn, Bjorn")
    );
    // A renamed Me joins the prompt like anyone else.
    let me = s.person_get_me().await.unwrap();
    s.person_update(
        me.id,
        PersonInput {
            display_name: "Mia".into(),
            organization: None,
            email: None,
            aliases: vec!["Elias".into()],
            notes: None,
        },
    )
    .await
    .unwrap();
    let prompt = s.vocabulary_prompt("sv".into()).await.unwrap();
    assert_eq!(
        prompt.text.as_deref(),
        Some("Ord och namn: Clueless, Mia, Elias, Björn, Bjorn")
    );
    assert!(s.vocabulary_list().await.unwrap().left_out.is_empty());

    for i in 0..40 {
        s.vocabulary_add(format!("Långtordsnummer{i:02}"))
            .await
            .unwrap();
    }
    let left_out = s.vocabulary_list().await.unwrap().left_out;
    assert!(left_out.contains(&"Björn".to_string()));
    assert!(!left_out.contains(&"Clueless".to_string()));
}
