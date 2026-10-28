use super::{normalize, ExtractContext};
use crate::model::{Quote, QuoteSource};

/// Shorter quotes ("jag tar") are too common to prove anything.
const MIN_WORDS: usize = 3;

/// Finds `quote` verbatim (after `normalize`, on word boundaries) in the transcript,
/// where it may span adjacent segments, or else in one line of the notes. The first
/// occurrence wins. `None` means the quote is no evidence and its item is dropped.
pub fn locate(quote: &str, ctx: &ExtractContext) -> Option<Quote> {
    let normalized = normalize(quote);
    if normalized.split(' ').count() < MIN_WORDS {
        return None;
    }
    let needle = format!(" {normalized} ");
    let mut found = Quote {
        text: quote.trim().to_string(),
        source: QuoteSource::Transcript,
        segment_id: None,
        speaker_id: None,
        start_ms: None,
        end_ms: None,
        note_line: None,
    };

    // The transcript in time order as one space-padded normalized string, with the
    // byte offset where each segment's text starts.
    let mut order: Vec<usize> = (0..ctx.segments.len()).collect();
    order.sort_by_key(|&i| ctx.segments[i].start_ms);
    let mut joined = String::from(" ");
    let mut starts: Vec<(usize, usize)> = Vec::new();
    for i in order {
        let text = normalize(&ctx.segments[i].text);
        if !text.is_empty() {
            starts.push((joined.len(), i));
            joined.push_str(&text);
            joined.push(' ');
        }
    }
    if let Some(at) = joined.find(&needle) {
        let segment_at = |offset: usize| {
            &ctx.segments[starts[starts.partition_point(|(s, _)| *s <= offset) - 1].1]
        };
        let (first, last) = (segment_at(at + 1), segment_at(at + needle.len() - 2));
        found.segment_id = Some(first.id.clone());
        found.speaker_id = first.speaker_id.clone();
        found.start_ms = Some(first.start_ms);
        found.end_ms = Some(last.end_ms);
        return Some(found);
    }

    let line = ctx
        .notes_md
        .lines()
        .position(|line| format!(" {} ", normalize(line)).contains(&needle))?;
    found.source = QuoteSource::Notes;
    found.note_line = Some(line as i64 + 1);
    Some(found)
}
