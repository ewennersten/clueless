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
