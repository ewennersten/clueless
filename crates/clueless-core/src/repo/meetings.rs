use serde_json::json;
use sqlx::SqliteConnection;

use crate::activity::{self, Changes};
use crate::model::{
    Channel, CreateMeetingInput, FineSegment, Meeting, MeetingDetail, MeetingSpeaker,
    MeetingStatus, MeetingSummary, NewSegment, Pass, Segment, TranscriptQuality,
    UpdateMeetingInput,
};
use crate::repo::{people, required, suggestions};
use crate::util::{new_id, now_iso};
use crate::{CoreError, Result};

fn clean_title(title: &Option<String>) -> Option<String> {
    title
        .as_ref()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
}

pub async fn get(conn: &mut SqliteConnection, id: &str) -> Result<Meeting> {
    sqlx::query_as::<_, Meeting>("SELECT * FROM meetings WHERE id = ?")
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or_else(|| CoreError::not_found("meeting", id))
}

/// Newest first.
pub async fn list(conn: &mut SqliteConnection) -> Result<Vec<MeetingSummary>> {
    Ok(sqlx::query_as::<_, MeetingSummary>(
        "SELECT id, title, status, transcript, started_at, ended_at,
                (SELECT COUNT(*) FROM suggestions s
                 WHERE s.meeting_id = meetings.id AND s.status = 'pending') AS pending_suggestions
         FROM meetings ORDER BY started_at DESC, rowid DESC",
    )
    .fetch_all(conn)
    .await?)
}

pub(crate) async fn current_segments(
    conn: &mut SqliteConnection,
    meeting: &Meeting,
) -> Result<Vec<Segment>> {
    let pass = match meeting.transcript {
        TranscriptQuality::Fine => Pass::Fine,
        _ => Pass::Live,
    };
    Ok(sqlx::query_as::<_, Segment>(
        "SELECT * FROM transcript_segments WHERE meeting_id = ? AND pass = ?
         ORDER BY start_ms, rowid",
    )
    .bind(&meeting.id)
    .bind(pass)
    .fetch_all(conn)
    .await?)
}

/// The current transcript as one string: the segment texts in order, one per line.
pub(crate) async fn transcript_text(
    conn: &mut SqliteConnection,
    meeting: &Meeting,
) -> Result<String> {
    let texts: Vec<String> = current_segments(conn, meeting)
        .await?
        .into_iter()
        .map(|s| s.text)
        .collect();
    Ok(texts.join("\n"))
}

/// Up to three of the speaker's longest segments, those with at least four words first;
/// shorter ones only fill up what is left. A segment without a letter or digit ("." or
/// "…") never counts.
fn lines_for(speaker_id: &str, segments: &[Segment]) -> Vec<String> {
    let mut lines: Vec<&str> = segments
        .iter()
        .filter(|s| s.speaker_id.as_deref() == Some(speaker_id))
        .map(|s| s.text.trim())
        .filter(|t| t.chars().any(char::is_alphanumeric))
        .collect();
    lines.sort_by_key(|t| {
        (
            t.split_whitespace().count() < 4,
            std::cmp::Reverse(t.chars().count()),
        )
    });
    lines.into_iter().take(3).map(String::from).collect()
}

/// The meeting with the segments of its current pass (fine once the fine pass has
/// replaced the live one) and its speakers, the microphone first. Speakers without a
/// segment in the pass (left over from an earlier pass) are left out, except the mic
/// speaker of a Remote meeting (the user).
pub async fn detail(conn: &mut SqliteConnection, id: &str) -> Result<MeetingDetail> {
    let meeting = get(conn, id).await?;
    let mut speakers = sqlx::query_as::<_, MeetingSpeaker>(
        "SELECT * FROM meeting_speakers WHERE meeting_id = ?
         ORDER BY (channel = 'mic') DESC, ordinal",
    )
    .bind(id)
    .fetch_all(&mut *conn)
    .await?;
    let segments = current_segments(conn, &meeting).await?;
    speakers.retain(|s| {
        (!meeting.hybrid && s.channel == Channel::Mic && s.ordinal == 0)
            || segments
                .iter()
                .any(|g| g.speaker_id.as_deref() == Some(&s.id))
    });
    for s in &mut speakers {
        s.lines = lines_for(&s.id, &segments);
    }
    let items = suggestions::items_for_meeting(conn, id).await?;
    let pending_suggestions = suggestions::pending_count(conn, id).await?;
    Ok(MeetingDetail {
        meeting,
        speakers,
        segments,
        items,
        pending_suggestions,
    })
}

pub async fn create(conn: &mut SqliteConnection, input: &CreateMeetingInput) -> Result<Meeting> {
    let language = required(&input.language, "language_required", "Language")?;
    let title = clean_title(&input.title);
    let me = people::get_me(conn).await?;
    let id = new_id();
    let now = now_iso();
    sqlx::query(
        "INSERT INTO meetings (id, title, language, status, transcript, started_at, created_at, updated_at)
         VALUES (?, ?, ?, 'recording', 'live', ?, ?, ?)",
    )
    .bind(&id)
    .bind(&title)
    .bind(&language)
    .bind(&now)
    .bind(&now)
    .bind(&now)
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "INSERT INTO meeting_speakers (id, meeting_id, channel, ordinal, person_id)
         VALUES (?, ?, 'mic', 0, ?)",
    )
    .bind(new_id())
    .bind(&id)
    .bind(&me.id)
    .execute(&mut *conn)
    .await?;
    activity::record(
        conn,
        None,
        "meeting",
        &id,
        "created",
        json!({ "title": title, "language": language }),
    )
    .await?;
    get(conn, &id).await
}

pub async fn update(
    conn: &mut SqliteConnection,
    id: &str,
    input: &UpdateMeetingInput,
) -> Result<Meeting> {
    let before = get(conn, id).await?;
    let title = match &input.title {
        Some(title) => clean_title(title),
        None => before.title.clone(),
    };
    let language = match &input.language {
        Some(language) => required(language, "language_required", "Language")?,
        None => before.language.clone(),
    };
    let notes_md = input
        .notes_md
        .clone()
        .unwrap_or_else(|| before.notes_md.clone());
    let mut changes = Changes::new();
    changes.track("title", &before.title, &title);
    changes.track("language", &before.language, &language);
    // Only the length: the notes must not outlive the meeting in the log.
    if notes_md != before.notes_md {
        changes.set("notesMd", json!({ "chars": notes_md.chars().count() }));
    }
    let speakers_done = input.speakers_done.unwrap_or(before.speakers_done);
    changes.track("speakersDone", &before.speakers_done, &speakers_done);
    let hybrid = input.hybrid.unwrap_or(before.hybrid);
    if hybrid != before.hybrid && before.status != MeetingStatus::Recording {
        // The fine pass has read it already, or is about to.
        return Err(CoreError::invalid(
            "hybrid_locked",
            "Remote or Hybrid can only be changed while recording",
        ));
    }
    changes.track("hybrid", &before.hybrid, &hybrid);
    if changes.is_empty() {
        return Ok(before);
    }
    sqlx::query(
        "UPDATE meetings SET title = ?, language = ?, notes_md = ?, speakers_done = ?, hybrid = ?, updated_at = ? WHERE id = ?",
    )
    .bind(&title)
    .bind(&language)
    .bind(&notes_md)
    .bind(speakers_done)
    .bind(hybrid)
    .bind(now_iso())
    .bind(id)
    .execute(&mut *conn)
    .await?;
    if hybrid != before.hybrid {
        // "Me" is the person of the mic speaker: in a Hybrid meeting nobody until named.
        let me = if hybrid {
            None
        } else {
            Some(people::get_me(conn).await?.id)
        };
        sqlx::query(
            "UPDATE meeting_speakers SET person_id = ? WHERE meeting_id = ? AND channel = 'mic' AND ordinal = 0",
        )
        .bind(me)
        .bind(id)
        .execute(&mut *conn)
        .await?;
    }
    activity::record(conn, None, "meeting", id, "updated", changes.into_payload()).await?;
    get(conn, id).await
}

/// Segments, speakers and search rows cascade; tasks created from the meeting keep
/// their quote but lose the link (FK `SET NULL`). The meeting's and its suggestions'
/// activity rows go too (they hold titles and edits); only a bare "deleted" stays.
pub async fn delete(conn: &mut SqliteConnection, id: &str) -> Result<()> {
    get(conn, id).await?;
    sqlx::query(
        "DELETE FROM activity_log
         WHERE (entity_type = 'meeting' AND entity_id = ?1)
            OR (entity_type = 'suggestion'
                AND entity_id IN (SELECT id FROM suggestions WHERE meeting_id = ?1))",
    )
    .bind(id)
    .execute(&mut *conn)
    .await?;
    sqlx::query("DELETE FROM meetings WHERE id = ?")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(conn, None, "meeting", id, "deleted", json!({})).await
}

pub async fn set_state(
    conn: &mut SqliteConnection,
    id: &str,
    status: MeetingStatus,
    transcript: Option<TranscriptQuality>,
) -> Result<Meeting> {
    let before = get(conn, id).await?;
    let transcript = transcript.unwrap_or(before.transcript);
    let mut changes = Changes::new();
    changes.track("status", &before.status, &status);
    changes.track("transcript", &before.transcript, &transcript);
    if changes.is_empty() {
        return Ok(before);
    }
    sqlx::query("UPDATE meetings SET status = ?, transcript = ?, updated_at = ? WHERE id = ?")
        .bind(status)
        .bind(transcript)
        .bind(now_iso())
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "meeting",
        id,
        "state_changed",
        changes.into_payload(),
    )
    .await?;
    get(conn, id).await
}

/// Stamp `ended_at` once; ending an ended meeting changes nothing.
pub async fn end(conn: &mut SqliteConnection, id: &str) -> Result<Meeting> {
    let before = get(conn, id).await?;
    if before.ended_at.is_some() {
        return Ok(before);
    }
    let now = now_iso();
    sqlx::query("UPDATE meetings SET ended_at = ?, updated_at = ? WHERE id = ?")
        .bind(&now)
        .bind(&now)
        .bind(id)
        .execute(&mut *conn)
        .await?;
    activity::record(conn, None, "meeting", id, "ended", json!({})).await?;
    get(conn, id).await
}

/// Meetings that are not `ready`, oldest first (resumed after a restart).
pub async fn unfinished(conn: &mut SqliteConnection) -> Result<Vec<Meeting>> {
    Ok(sqlx::query_as::<_, Meeting>(
        "SELECT * FROM meetings WHERE status != 'ready' ORDER BY started_at, rowid",
    )
    .fetch_all(conn)
    .await?)
}

async fn speaker_id(
    conn: &mut SqliteConnection,
    meeting_id: &str,
    channel: Channel,
    ordinal: i64,
) -> Result<Option<String>> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM meeting_speakers WHERE meeting_id = ? AND channel = ? AND ordinal = ?",
    )
    .bind(meeting_id)
    .bind(channel)
    .bind(ordinal)
    .fetch_optional(conn)
    .await?)
}

async fn insert_segment(
    conn: &mut SqliteConnection,
    meeting_id: &str,
    speaker_id: Option<&str>,
    segment: &NewSegment,
) -> Result<Segment> {
    let id = new_id();
    sqlx::query(
        "INSERT INTO transcript_segments (id, meeting_id, speaker_id, channel, pass, start_ms, end_ms, text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(meeting_id)
    .bind(speaker_id)
    .bind(segment.channel)
    .bind(segment.pass)
    .bind(segment.start_ms)
    .bind(segment.end_ms)
    .bind(&segment.text)
    .execute(&mut *conn)
    .await?;
    Ok(Segment {
        id,
        meeting_id: meeting_id.to_string(),
        speaker_id: speaker_id.map(String::from),
        channel: segment.channel,
        pass: segment.pass,
        start_ms: segment.start_ms,
        end_ms: segment.end_ms,
        text: segment.text.clone(),
    })
}

/// Microphone segments belong to the microphone speaker; system segments stay
/// unattributed until the fine pass assigns speakers.
pub async fn append_segment(
    conn: &mut SqliteConnection,
    meeting_id: &str,
    segment: &NewSegment,
) -> Result<Segment> {
    get(conn, meeting_id).await?;
    let speaker = match segment.channel {
        Channel::Mic => speaker_id(conn, meeting_id, Channel::Mic, 0).await?,
        Channel::System => None,
    };
    let saved = insert_segment(conn, meeting_id, speaker.as_deref(), segment).await?;
    activity::record(
        conn,
        None,
        "meeting",
        meeting_id,
        "segment_added",
        json!({ "segmentId": saved.id, "channel": segment.channel, "pass": segment.pass }),
    )
    .await?;
    Ok(saved)
}

/// Name (or unname) a system speaker, or a mic speaker (room voice, ordinal 1..n) of a
/// Hybrid meeting. Once every speaker that speaks in the current pass has a person, "Who's
/// who?" is done. The mic's ordinal 0 is never named: in a Remote meeting it is the user,
/// in a Hybrid one it holds the room speech outside every voice ("Rummet").
pub async fn assign_speaker(
    conn: &mut SqliteConnection,
    id: &str,
    person_id: Option<&str>,
) -> Result<MeetingSpeaker> {
    let mut speaker =
        sqlx::query_as::<_, MeetingSpeaker>("SELECT * FROM meeting_speakers WHERE id = ?")
            .bind(id)
            .fetch_optional(&mut *conn)
            .await?
            .ok_or_else(|| CoreError::not_found("meeting_speaker", id))?;
    let meeting = get(conn, &speaker.meeting_id).await?;
    if speaker.channel == Channel::Mic && (!meeting.hybrid || speaker.ordinal == 0) {
        return Err(CoreError::invalid(
            "invalid_speaker",
            "The mic of a Remote meeting is the user, and the room's leftover speech has no name",
        ));
    }
    if let Some(person_id) = person_id {
        people::get(conn, person_id).await?;
    }
    sqlx::query("UPDATE meeting_speakers SET person_id = ? WHERE id = ?")
        .bind(person_id)
        .bind(id)
        .execute(&mut *conn)
        .await?;
    // The speaker's pending suggestions follow the name (unnaming clears them again);
    // accepted tasks and assignees picked by hand (no speaker) stay.
    let filled = sqlx::query(
        "UPDATE suggestions SET assignee_person_id = ?, updated_at = ?
             WHERE assignee_speaker_id = ? AND status = 'pending'",
    )
    .bind(person_id)
    .bind(now_iso())
    .bind(id)
    .execute(&mut *conn)
    .await?
    .rows_affected();
    let segments = current_segments(conn, &meeting).await?;
    let unnamed: Vec<String> = sqlx::query_scalar(
        "SELECT id FROM meeting_speakers WHERE meeting_id = ? AND person_id IS NULL
         AND NOT (channel = 'mic' AND ordinal = 0)",
    )
    .bind(&meeting.id)
    .fetch_all(&mut *conn)
    .await?;
    let done = !meeting.speakers_done
        && !unnamed
            .iter()
            .any(|u| segments.iter().any(|g| g.speaker_id.as_deref() == Some(u)));
    if done {
        sqlx::query("UPDATE meetings SET speakers_done = 1, updated_at = ? WHERE id = ?")
            .bind(now_iso())
            .bind(&meeting.id)
            .execute(&mut *conn)
            .await?;
    }
    activity::record(
        conn,
        None,
        "meeting",
        &meeting.id,
        "speaker_assigned",
        json!({
            "speakerId": id,
            "personId": person_id,
            "speakersDone": done,
            "suggestionsFilled": filled,
        }),
    )
    .await?;
    speaker.person_id = person_id.map(String::from);
    speaker.lines = lines_for(id, &segments);
    Ok(speaker)
}

/// Swap the transcript for the fine pass: every earlier segment is deleted, speakers
/// are created per channel and ordinal (existing ones are kept with their person), and
/// the meeting's transcript becomes `fine`. A mic segment without a speaker belongs to
/// the live mic speaker (ordinal 0).
pub async fn replace_transcript(
    conn: &mut SqliteConnection,
    meeting_id: &str,
    segments: &[FineSegment],
) -> Result<()> {
    get(conn, meeting_id).await?;
    if let Some(bad) = segments.iter().find(|s| s.speaker.is_some_and(|n| n < 1)) {
        return Err(CoreError::invalid(
            "invalid_speaker",
            format!("Speaker ordinals start at 1, got {:?}", bad.speaker),
        ));
    }
    sqlx::query("DELETE FROM transcript_segments WHERE meeting_id = ?")
        .bind(meeting_id)
        .execute(&mut *conn)
        .await?;
    for segment in segments {
        let (channel, ordinal) = match (segment.channel, segment.speaker) {
            (Channel::Mic, None) => (Channel::Mic, Some(0)),
            (channel, ordinal) => (channel, ordinal),
        };
        let speaker = match ordinal {
            None => None,
            Some(ordinal) => match speaker_id(conn, meeting_id, channel, ordinal).await? {
                Some(id) => Some(id),
                None => {
                    let id = new_id();
                    sqlx::query(
                        "INSERT INTO meeting_speakers (id, meeting_id, channel, ordinal) VALUES (?, ?, ?, ?)",
                    )
                    .bind(&id)
                    .bind(meeting_id)
                    .bind(channel)
                    .bind(ordinal)
                    .execute(&mut *conn)
                    .await?;
                    Some(id)
                }
            },
        };
        let new = NewSegment {
            channel: segment.channel,
            pass: Pass::Fine,
            start_ms: segment.start_ms,
            end_ms: segment.end_ms,
            text: segment.text.clone(),
        };
        insert_segment(conn, meeting_id, speaker.as_deref(), &new).await?;
    }
    sqlx::query("UPDATE meetings SET transcript = 'fine', updated_at = ? WHERE id = ?")
        .bind(now_iso())
        .bind(meeting_id)
        .execute(&mut *conn)
        .await?;
    activity::record(
        conn,
        None,
        "meeting",
        meeting_id,
        "transcript_replaced",
        json!({ "segments": segments.len() }),
    )
    .await
}
