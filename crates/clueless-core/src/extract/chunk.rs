use super::ExtractContext;
use crate::model::{Channel, Segment};

/// Characters per chunk the app sends to the model, and transcript lines shared by
/// consecutive chunks.
pub const CHUNK_CHARS: usize = 12_000;
pub const CHUNK_OVERLAP: usize = 3;

/// The transcript as "[mm:ss] Name: text" lines (h:mm:ss from one hour), cut into
/// chunks of at most `max_chars` characters where consecutive chunks share their last
/// and first `overlap` lines. Non-empty notes close the last chunk under
/// "Anteckningar:".
pub fn chunks(ctx: &ExtractContext, max_chars: usize, overlap: usize) -> Vec<String> {
    let mut segments: Vec<&Segment> = ctx.segments.iter().collect();
    segments.sort_by_key(|s| s.start_ms);
    let mut units: Vec<String> = segments
        .into_iter()
        .filter(|s| !s.text.trim().is_empty())
        .map(|s| {
            let text = s.text.split_whitespace().collect::<Vec<_>>().join(" ");
            format!("{} {}: {text}", timestamp(s.start_ms), speaker_name(s, ctx))
        })
        .collect();
    let notes = ctx.notes_md.trim();
    if !notes.is_empty() {
        units.push(format!("Anteckningar:\n{notes}"));
    }
    // shortcut: a single line or notes block over `max_chars` is cut off; segments
    // and notes that long do not occur in practice.
    for unit in &mut units {
        if unit.chars().count() > max_chars {
            *unit = unit.chars().take(max_chars).collect();
        }
    }

    let mut out = Vec::new();
    let mut start = 0;
    while start < units.len() {
        let (mut end, mut len) = (start + 1, units[start].chars().count());
        while end < units.len() && len + 1 + units[end].chars().count() <= max_chars {
            len += 1 + units[end].chars().count();
            end += 1;
        }
        out.push(units[start..end].join("\n"));
        if end == units.len() {
            break;
        }
        start = end.saturating_sub(overlap).max(start + 1);
    }
    out
}

fn timestamp(ms: i64) -> String {
    let s = ms.max(0) / 1000;
    let (h, m, s) = (s / 3600, s / 60 % 60, s % 60);
    if h > 0 {
        format!("[{h}:{m:02}:{s:02}]")
    } else {
        format!("[{m:02}:{s:02}]")
    }
}

fn speaker_name(segment: &Segment, ctx: &ExtractContext) -> String {
    let person = |id: &str| {
        ctx.people
            .iter()
            .find(|p| p.id == id)
            .map(|p| p.display_name.clone())
    };
    let speaker = segment
        .speaker_id
        .as_ref()
        .and_then(|id| ctx.speakers.iter().find(|s| &s.id == id));
    // The speaker's person (Me on a remote meeting's mic); else the room voice or the
    // system speaker by number.
    speaker
        .map(|s| {
            s.person_id
                .as_deref()
                .and_then(person)
                .unwrap_or_else(|| match s.channel {
                    Channel::Mic if s.ordinal == 0 => "Rummet".into(),
                    Channel::Mic => format!("Rummet {}", s.ordinal),
                    Channel::System => format!("Talare {}", s.ordinal),
                })
        })
        .unwrap_or_else(|| "Okänd".into())
}
