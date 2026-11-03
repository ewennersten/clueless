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

use clueless_core::model::*;
use clueless_core::Store;

async fn new_meeting(s: &Store, title: Option<&str>) -> Meeting {
    s.meeting_create(CreateMeetingInput {
        title: title.map(Into::into),
        language: "sv".into(),
    })
    .await
    .unwrap()
}

fn seg(channel: Channel, pass: Pass, start_ms: i64, end_ms: i64, text: &str) -> NewSegment {
    NewSegment {
        channel,
        pass,
        start_ms,
        end_ms,
        text: text.into(),
    }
}

fn fine(channel: Channel, speaker: Option<i64>, start_ms: i64, text: &str) -> FineSegment {
    FineSegment {
        channel,
        speaker,
        start_ms,
        end_ms: start_ms + 500,
        text: text.into(),
    }
}

#[tokio::test]
async fn create_sets_recording_and_mic_speaker_is_me() {
    let s = store().await;
    let m = new_meeting(&s, None).await;
    assert_eq!(m.status, MeetingStatus::Recording);
    assert_eq!(m.transcript, TranscriptQuality::Live);
    assert_eq!(m.notes_md, "");
    let me = s.person_get_me().await.unwrap();
    let d = s.meeting_get(m.id).await.unwrap();
    assert_eq!(d.speakers.len(), 1);
    assert_eq!(d.speakers[0].channel, Channel::Mic);
    assert_eq!(d.speakers[0].ordinal, 0);
    assert_eq!(d.speakers[0].person_id.as_deref(), Some(me.id.as_str()));
}

#[tokio::test]
async fn segments_append_in_order_and_mic_gets_me() {
    let s = store().await;
    let m = new_meeting(&s, None).await;
    let sys = s
        .segment_append(
            m.id.clone(),
            seg(Channel::System, Pass::Live, 1000, 2000, "b"),
        )
        .await
        .unwrap();
    let mic = s
        .segment_append(m.id.clone(), seg(Channel::Mic, Pass::Live, 0, 900, "a"))
        .await
        .unwrap();
    assert_eq!(sys.speaker_id, None);
    let d = s.meeting_get(m.id).await.unwrap();
    assert_eq!(mic.speaker_id.as_deref(), Some(d.speakers[0].id.as_str()));
    let texts: Vec<_> = d.segments.iter().map(|x| x.text.as_str()).collect();
    assert_eq!(texts, ["a", "b"]);
}

#[tokio::test]
async fn transcript_replace_swaps_live_for_fine_with_speakers() {
    let s = store().await;
    let m = new_meeting(&s, None).await;
    for (i, t) in ["x", "y"].iter().enumerate() {
        let start = i as i64 * 1000;
        s.segment_append(
            m.id.clone(),
            seg(Channel::Mic, Pass::Live, start, start + 900, t),
        )
        .await
        .unwrap();
    }
    s.transcript_replace(
        m.id.clone(),
        vec![
            fine(Channel::Mic, None, 0, "hej"),
            fine(Channel::System, Some(1), 1000, "hallå"),
            fine(Channel::System, Some(2), 2000, "tjena"),
        ],
    )
    .await
    .unwrap();
    let d = s.meeting_get(m.id).await.unwrap();
    assert_eq!(d.meeting.transcript, TranscriptQuality::Fine);
    assert!(d.segments.iter().all(|x| x.pass == Pass::Fine));
    assert_eq!(d.segments.len(), 3);
    let ordinals: Vec<_> = d.speakers.iter().map(|x| x.ordinal).collect();
    assert_eq!(ordinals, [0, 1, 2]);
    assert_eq!(
        d.segments[0].speaker_id.as_deref(),
        Some(d.speakers[0].id.as_str())
    );
    assert_eq!(
        d.segments[2].speaker_id.as_deref(),
        Some(d.speakers[2].id.as_str())
    );
}

#[tokio::test]
async fn update_notes_and_title() {
    let s = store().await;
    let m = new_meeting(&s, None).await;
    let u = s
        .meeting_update(
            m.id.clone(),
            UpdateMeetingInput {
                title: Some(Some(" Veckans möte ".into())),
                notes_md: Some("anteckningar".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(u.title.as_deref(), Some("Veckans möte"));
    assert_eq!(u.notes_md, "anteckningar");
    let cleared = s
        .meeting_update(
            m.id,
            UpdateMeetingInput {
                title: Some(None),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(cleared.title, None);
}

#[tokio::test]
async fn update_rejects_blank_language() {
    let s = store().await;
    let m = new_meeting(&s, None).await;
    let err = s
        .meeting_update(
            m.id,
            UpdateMeetingInput {
                language: Some("  ".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap_err();
    assert_eq!(err.code(), "language_required");
}

#[tokio::test]
async fn delete_cascades_and_unlinks_tasks() {
    let s = store().await;
    let m = new_meeting(&s, None).await;
    s.segment_append(m.id.clone(), seg(Channel::Mic, Pass::Live, 0, 10, "hej"))
        .await
        .unwrap();
    let t = s
        .task_create(CreateTaskInput {
            title: "T".into(),
            source: Some(TaskSource {
                meeting_id: Some(m.id.clone()),
                ..Default::default()
            }),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(t.task.source_meeting_id.as_deref(), Some(m.id.as_str()));
    s.meeting_delete(m.id.clone()).await.unwrap();
    assert_eq!(
        s.task_get(t.task.id).await.unwrap().task.source_meeting_id,
        None
    );
    for table in [
        "transcript_segments",
        "meeting_speakers",
        "segments_fts",
        "meetings_fts",
    ] {
        let n: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM {table}"))
            .fetch_one(s.pool())
            .await
            .unwrap();
        assert_eq!(n, 0, "{table}");
    }
    assert_eq!(s.meeting_get(m.id).await.unwrap_err().code(), "not_found");
}

#[tokio::test]
async fn search_finds_title_notes_and_transcript() {
    let s = store().await;
    let a = new_meeting(&s, Some("Veckans möte")).await;
    let b = new_meeting(&s, Some("Annat")).await;
    let c = new_meeting(&s, Some("Tredje")).await;
    s.meeting_update(
        b.id.clone(),
        UpdateMeetingInput {
            notes_md: Some("Region Skåne".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    s.segment_append(
        c.id.clone(),
        seg(Channel::Mic, Pass::Live, 0, 10, "skicka offerten"),
    )
    .await
    .unwrap();
    let ids = |hits: Vec<MeetingHit>| hits.into_iter().map(|h| h.meeting_id).collect::<Vec<_>>();
    assert_eq!(
        ids(s.meetings_search("offerten".into(), None).await.unwrap()),
        [c.id]
    );
    assert_eq!(
        ids(s.meetings_search("Region".into(), None).await.unwrap()),
        [b.id]
    );
    let hits = s.meetings_search("möte".into(), None).await.unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].meeting_id, a.id);
    assert_eq!(hits[0].title.as_deref(), Some("Veckans möte"));
    assert!(s
        .meetings_search(" ".into(), None)
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn unfinished_lists_non_ready_oldest_first() {
    let s = store().await;
    let first = new_meeting(&s, Some("1")).await;
    let second = new_meeting(&s, Some("2")).await;
    let done = new_meeting(&s, Some("3")).await;
    s.meeting_set_state(done.id.clone(), MeetingStatus::Ready, None)
        .await
        .unwrap();
    s.meeting_set_state(
        second.id.clone(),
        MeetingStatus::Processing,
        Some(TranscriptQuality::Rough),
    )
    .await
    .unwrap();
    let ids: Vec<_> = s
        .meetings_unfinished()
        .await
        .unwrap()
        .into_iter()
        .map(|m| m.id)
        .collect();
    assert_eq!(ids, [first.id.clone(), second.id.clone()]);
    let ended = s.meeting_end(first.id.clone()).await.unwrap();
    assert!(ended.ended_at.is_some());
    // Newest first in the list.
    let listed: Vec<_> = s
        .meetings_list()
        .await
        .unwrap()
        .into_iter()
        .map(|m| m.id)
        .collect();
    assert_eq!(listed, [done.id, second.id, first.id]);
}

async fn person(s: &Store, name: &str) -> Person {
    s.person_create(PersonInput {
        display_name: name.into(),
        organization: None,
        email: None,
        aliases: vec![],
        notes: None,
    })
    .await
    .unwrap()
}

/// A meeting with a fine pass: `Talare 1` has four lines, `Talare 2` one, plus the mic.
async fn diarized(s: &Store) -> (Meeting, MeetingDetail) {
    let m = new_meeting(s, None).await;
    s.transcript_replace(
        m.id.clone(),
        vec![
            fine(Channel::Mic, None, 0, "hej allihopa välkomna"),
            fine(Channel::System, Some(1), 1000, "ett två tre"),
            fine(
                Channel::System,
                Some(1),
                2000,
                "vi behöver skicka offerten till kunden",
            ),
            fine(Channel::System, Some(1), 3000, "jag tar den här uppgiften"),
            fine(
                Channel::System,
                Some(1),
                4000,
                "okej nu kör vi igång med planen",
            ),
            fine(Channel::System, Some(1), 5000, "den här är kortare"),
            fine(
                Channel::System,
                Some(2),
                6000,
                "precis det jag tänkte också",
            ),
        ],
    )
    .await
    .unwrap();
    let d = s.meeting_get(m.id.clone()).await.unwrap();
    (m, d)
}

#[tokio::test]
async fn assign_sets_person_and_lines_are_longest() {
    let s = store().await;
    let (m, d) = diarized(&s).await;
    let one = d.speakers.iter().find(|x| x.ordinal == 1).unwrap();
    assert_eq!(
        one.lines,
        [
            "vi behöver skicka offerten till kunden",
            "okej nu kör vi igång med planen",
            "jag tar den här uppgiften",
        ]
    );
    let two = d.speakers.iter().find(|x| x.ordinal == 2).unwrap();
    assert_eq!(two.lines, ["precis det jag tänkte också"]);
    assert!(!d.meeting.speakers_done);

    let anna = person(&s, "Anna").await;
    let saved = s
        .speaker_assign(one.id.clone(), Some(anna.id.clone()))
        .await
        .unwrap();
    assert_eq!(saved.person_id.as_deref(), Some(anna.id.as_str()));
    let d = s.meeting_get(m.id).await.unwrap();
    assert!(!d.meeting.speakers_done, "Talare 2 is still unnamed");
    let one = d.speakers.iter().find(|x| x.ordinal == 1).unwrap();
    assert_eq!(one.person_id.as_deref(), Some(anna.id.as_str()));
    let err = s
        .speaker_assign(one.id.clone(), Some("missing".into()))
        .await
        .unwrap_err();
    assert_eq!(err.code(), "not_found");
}

/// The lines the single system speaker of a fresh fine pass gets.
async fn lines_of(texts: &[&str]) -> Vec<String> {
    let s = store().await;
    let m = new_meeting(&s, None).await;
    let segments = texts
        .iter()
        .enumerate()
        .map(|(i, t)| fine(Channel::System, Some(1), i as i64 * 1000, t))
        .collect();
    s.transcript_replace(m.id.clone(), segments).await.unwrap();
    let d = s.meeting_get(m.id).await.unwrap();
    d.speakers
        .into_iter()
        .find(|x| x.channel == Channel::System)
        .unwrap()
        .lines
}

#[tokio::test]
async fn lines_fall_back_to_short_ones_longest_first() {
    assert_eq!(
        lines_of(&["ja", "precis så", "okej då", "nej"]).await,
        ["precis så", "okej då", "nej"]
    );
}

#[tokio::test]
async fn long_line_beats_short_ones_and_short_fill_up() {
    assert_eq!(
        lines_of(&["en riktigt lång mening här", "hej då", "tack"]).await,
        ["en riktigt lång mening här", "hej då", "tack"]
    );
    // A four-word line wins over a longer line of fewer words.
    assert_eq!(
        lines_of(&["fantastiskt", "a b c d"]).await,
        ["a b c d", "fantastiskt"]
    );
}

#[tokio::test]
async fn lines_without_letters_or_digits_never_count() {
    assert!(lines_of(&["."]).await.is_empty());
    assert_eq!(lines_of(&[". . . .", "…", "ok"]).await, ["ok"]);
}

#[tokio::test]
async fn assigning_last_speaker_marks_done() {
    let s = store().await;
    let (m, d) = diarized(&s).await;
    let anna = person(&s, "Anna").await;
    for x in d.speakers.iter().filter(|x| x.channel == Channel::System) {
        s.speaker_assign(x.id.clone(), Some(anna.id.clone()))
            .await
            .unwrap();
    }
    assert!(
        s.meeting_get(m.id.clone())
            .await
            .unwrap()
            .meeting
            .speakers_done
    );
    // "Hoppa över" sets the flag directly.
    let (m2, _) = diarized(&s).await;
    let u = s
        .meeting_update(
            m2.id,
            UpdateMeetingInput {
                speakers_done: Some(true),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(u.speakers_done);
}

#[tokio::test]
async fn orphan_speakers_are_hidden_and_do_not_block_done() {
    let s = store().await;
    let (m, _) = diarized(&s).await;
    // A second fine pass without Talare 2 leaves it as an orphan row.
    s.transcript_replace(
        m.id.clone(),
        vec![fine(
            Channel::System,
            Some(1),
            1000,
            "vi behöver skicka offerten till kunden",
        )],
    )
    .await
    .unwrap();
    let d = s.meeting_get(m.id.clone()).await.unwrap();
    let ordinals: Vec<_> = d.speakers.iter().map(|x| x.ordinal).collect();
    assert_eq!(ordinals, [0, 1]);
    let anna = person(&s, "Anna").await;
    let one = d.speakers.iter().find(|x| x.ordinal == 1).unwrap();
    s.speaker_assign(one.id.clone(), Some(anna.id))
        .await
        .unwrap();
    assert!(s.meeting_get(m.id).await.unwrap().meeting.speakers_done);
}

#[tokio::test]
async fn remote_mic_speaker_cannot_be_assigned() {
    let s = store().await;
    let (m, d) = diarized(&s).await;
    let mic = d
        .speakers
        .iter()
        .find(|x| x.channel == Channel::Mic)
        .unwrap();
    let anna = person(&s, "Anna").await;
    let err = s
        .speaker_assign(mic.id.clone(), Some(anna.id))
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_speaker");
    let err = s.speaker_assign("nope".into(), None).await.unwrap_err();
    assert_eq!(err.code(), "not_found");
    assert!(!s.meeting_get(m.id).await.unwrap().meeting.speakers_done);
}

async fn set_hybrid(
    s: &Store,
    id: &str,
    hybrid: bool,
) -> Result<Meeting, clueless_core::CoreError> {
    s.meeting_update(
        id.into(),
        UpdateMeetingInput {
            hybrid: Some(hybrid),
            ..Default::default()
        },
    )
    .await
}

/// From the table: a Hybrid meeting's detail hides the mic speaker until it has lines.
async fn mic_person(s: &Store, id: &str) -> Option<String> {
    sqlx::query_scalar(
        "SELECT person_id FROM meeting_speakers
         WHERE meeting_id = ? AND channel = 'mic' AND ordinal = 0",
    )
    .bind(id)
    .fetch_one(s.pool())
    .await
    .unwrap()
}

#[tokio::test]
async fn hybrid_defaults_to_false_and_toggles_the_mic_person() {
    let s = store().await;
    let me = s.person_get_me().await.unwrap();
    let m = new_meeting(&s, None).await;
    assert!(!m.hybrid);
    assert_eq!(mic_person(&s, &m.id).await, Some(me.id.clone()));

    let u = set_hybrid(&s, &m.id, true).await.unwrap();
    assert!(u.hybrid);
    assert_eq!(mic_person(&s, &m.id).await, None);
    let payload: String = sqlx::query_scalar(
        "SELECT payload_json FROM activity_log WHERE entity_id = ? AND action = 'updated'
         ORDER BY rowid DESC LIMIT 1",
    )
    .bind(&m.id)
    .fetch_one(s.pool())
    .await
    .unwrap();
    assert!(
        payload.contains("\"hybrid\":{\"from\":false,\"to\":true}"),
        "{payload}"
    );

    let u = set_hybrid(&s, &m.id, false).await.unwrap();
    assert!(!u.hybrid);
    assert_eq!(mic_person(&s, &m.id).await, Some(me.id));
}

#[tokio::test]
async fn hybrid_is_locked_after_recording() {
    let s = store().await;
    let m = new_meeting(&s, None).await;
    // What Stop does (recorder::stop).
    s.meeting_end(m.id.clone()).await.unwrap();
    s.meeting_set_state(m.id.clone(), MeetingStatus::Waiting, None)
        .await
        .unwrap();
    let err = set_hybrid(&s, &m.id, true).await.unwrap_err();
    assert_eq!(err.code(), "hybrid_locked");
    let u = s
        .meeting_update(
            m.id,
            UpdateMeetingInput {
                title: Some(Some("Efteråt".into())),
                hybrid: Some(false),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(u.title.as_deref(), Some("Efteråt"));
}

#[tokio::test]
async fn hybrid_transcript_creates_room_speakers() {
    let s = store().await;
    let m = new_meeting(&s, None).await;
    set_hybrid(&s, &m.id, true).await.unwrap();
    s.transcript_replace(
        m.id.clone(),
        vec![
            fine(Channel::Mic, Some(1), 0, "hej allihopa"),
            fine(Channel::Mic, Some(2), 1000, "tjena"),
            fine(Channel::Mic, Some(1), 2000, "då kör vi"),
            fine(Channel::System, Some(1), 3000, "hallå där"),
        ],
    )
    .await
    .unwrap();
    let d = s.meeting_get(m.id.clone()).await.unwrap();
    let speakers: Vec<_> = d
        .speakers
        .iter()
        .map(|x| (x.channel, x.ordinal, x.person_id.is_some()))
        .collect();
    assert_eq!(
        speakers,
        [
            (Channel::Mic, 1, false),
            (Channel::Mic, 2, false),
            (Channel::System, 1, false),
        ]
    );
    assert_eq!(
        d.segments[2].speaker_id.as_deref(),
        Some(d.speakers[0].id.as_str())
    );
    let err = s
        .transcript_replace(m.id, vec![fine(Channel::Mic, Some(0), 0, "hej")])
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_speaker");
}

#[tokio::test]
async fn remote_mic_speaker_is_listed_without_lines() {
    let s = store().await;
    let m = new_meeting(&s, None).await;
    s.transcript_replace(
        m.id.clone(),
        vec![fine(Channel::System, Some(1), 0, "hallå där borta")],
    )
    .await
    .unwrap();
    let d = s.meeting_get(m.id).await.unwrap();
    let ordinals: Vec<_> = d.speakers.iter().map(|x| (x.channel, x.ordinal)).collect();
    assert_eq!(ordinals, [(Channel::Mic, 0), (Channel::System, 1)]);
    assert!(d.speakers[0].lines.is_empty());
}

#[tokio::test]
async fn room_voice_can_be_named_me_and_fills_suggestions() {
    let s = store().await;
    let me = s.person_get_me().await.unwrap();
    let anna = person(&s, "Anna").await;
    let m = new_meeting(&s, None).await;
    set_hybrid(&s, &m.id, true).await.unwrap();
    s.transcript_replace(
        m.id.clone(),
        vec![
            fine(Channel::Mic, Some(1), 0, "jag tar det"),
            fine(Channel::Mic, Some(2), 1000, "bra"),
            fine(Channel::System, Some(1), 2000, "hallå"),
        ],
    )
    .await
    .unwrap();
    let d = s.meeting_get(m.id.clone()).await.unwrap();
    let voice = |ch: Channel, n: i64| {
        d.speakers
            .iter()
            .find(|x| x.channel == ch && x.ordinal == n)
            .unwrap()
            .id
            .clone()
    };
    s.meeting_apply_analysis(
        m.id.clone(),
        Analysis {
            summary: "Sammanfattning".into(),
            items: vec![],
            suggestions: vec![NewSuggestion {
                title: "Ta det".into(),
                description_md: None,
                assignee_person_id: None,
                assignee_speaker_id: Some(voice(Channel::Mic, 1)),
                due_at: None,
                board_id: None,
                quote: Quote {
                    text: "jag tar det".into(),
                    source: QuoteSource::Transcript,
                    segment_id: None,
                    speaker_id: None,
                    start_ms: Some(0),
                    end_ms: Some(500),
                    note_line: None,
                },
            }],
        },
    )
    .await
    .unwrap();

    let saved = s
        .speaker_assign(voice(Channel::Mic, 1), Some(me.id.clone()))
        .await
        .unwrap();
    assert_eq!(saved.person_id.as_deref(), Some(me.id.as_str()));
    let pending = s.suggestions_list(Some(m.id.clone())).await.unwrap();
    assert_eq!(
        pending[0].assignee_person_id.as_deref(),
        Some(me.id.as_str())
    );
    s.speaker_assign(voice(Channel::Mic, 2), Some(anna.id.clone()))
        .await
        .unwrap();
    assert!(
        !s.meeting_get(m.id.clone())
            .await
            .unwrap()
            .meeting
            .speakers_done
    );
    s.speaker_assign(voice(Channel::System, 1), Some(anna.id))
        .await
        .unwrap();
    assert!(s.meeting_get(m.id).await.unwrap().meeting.speakers_done);
}

#[tokio::test]
async fn hybrid_leftover_room_speech_is_never_named_and_never_blocks_done() {
    let s = store().await;
    let anna = person(&s, "Anna").await;
    let m = new_meeting(&s, None).await;
    set_hybrid(&s, &m.id, true).await.unwrap();
    s.transcript_replace(
        m.id.clone(),
        vec![
            fine(Channel::Mic, Some(1), 0, "hej allihopa"),
            fine(Channel::Mic, None, 1000, "jag tar det"),
            fine(Channel::System, Some(1), 2000, "hallå"),
        ],
    )
    .await
    .unwrap();
    let d = s.meeting_get(m.id.clone()).await.unwrap();
    let voice = |ch: Channel, n: i64| {
        d.speakers
            .iter()
            .find(|x| x.channel == ch && x.ordinal == n)
            .unwrap()
            .id
            .clone()
    };
    // The leftover lines sit on the mic's ordinal 0, without a person ("Rummet").
    assert_eq!(mic_person(&s, &m.id).await, None);
    let err = s
        .speaker_assign(voice(Channel::Mic, 0), Some(anna.id.clone()))
        .await
        .unwrap_err();
    assert_eq!(err.code(), "invalid_speaker");
    assert_eq!(mic_person(&s, &m.id).await, None);

    s.speaker_assign(voice(Channel::Mic, 1), Some(anna.id.clone()))
        .await
        .unwrap();
    s.speaker_assign(voice(Channel::System, 1), Some(anna.id))
        .await
        .unwrap();
    assert!(s.meeting_get(m.id).await.unwrap().meeting.speakers_done);
}
