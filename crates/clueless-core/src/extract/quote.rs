use std::collections::HashSet;

use super::{normalize, ExtractContext};
use crate::model::{Quote, QuoteSource};

/// Shorter quotes ("jag tar") are too common to prove anything.
const MIN_WORDS: usize = 3;
/// Function words: a quote made only of these ("och det är") is found in any meeting.
const STOPWORDS: [&str; 47] = [
    "och", "det", "är", "att", "jag", "du", "vi", "de", "den", "en", "ett", "som", "på", "i", "av",
    "för", "med", "till", "så", "men", "om", "inte", "har", "kan", "ska", "var", "nu", "ja", "nej",
    "okej", "the", "a", "an", "and", "is", "it", "to", "of", "in", "on", "that", "we", "you", "i",
    "yes", "no", "ok",
];

/// The normalized quote, if it is long and specific enough to be evidence.
fn evidence_text(quote: &str) -> Option<String> {
    let normalized = normalize(quote);
    let words: Vec<&str> = normalized.split(' ').collect();
    (words.len() >= MIN_WORDS && words.iter().any(|w| !STOPWORDS.contains(w))).then_some(normalized)
}

/// Every occurrence of `normalized` in the transcript (time order, on word
/// boundaries), as the indices into `ctx.segments` it spans, earliest first.
fn transcript_matches(normalized: &str, ctx: &ExtractContext) -> Vec<Vec<usize>> {
    // The transcript as one space-padded normalized string, with the byte offset
    // where each segment's text starts.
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
    let needle = format!(" {normalized} ");
    let position = |offset: usize| starts.partition_point(|(s, _)| *s <= offset) - 1;
    let mut out = Vec::new();
    let mut from = 0;
    // Searching from one past each hit keeps occurrences that share a space.
    while let Some(at) = joined[from..].find(&needle).map(|at| at + from) {
        let (first, last) = (position(at + 1), position(at + needle.len() - 2));
        out.push(starts[first..=last].iter().map(|(_, i)| *i).collect());
        from = at + 1;
    }
    out
}

/// Finds `quote` verbatim (after `normalize`, on word boundaries) in the transcript,
/// where it may span adjacent segments, or else in one line of the notes. The first
/// occurrence wins. `None` means the quote is no evidence and its item is dropped.
pub fn locate(quote: &str, ctx: &ExtractContext) -> Option<Quote> {
    let normalized = evidence_text(quote)?;
    let mut found = Quote {
        text: quote.trim().to_string(),
        source: QuoteSource::Transcript,
        segment_id: None,
        speaker_id: None,
        start_ms: None,
        end_ms: None,
        note_line: None,
    };
    if let Some(span) = transcript_matches(&normalized, ctx).first() {
        let first = &ctx.segments[span[0]];
        found.segment_id = Some(first.id.clone());
        found.speaker_id = first.speaker_id.clone();
        found.start_ms = Some(first.start_ms);
        found.end_ms = Some(ctx.segments[span[span.len() - 1]].end_ms);
        return Some(found);
    }

    let needle = format!(" {normalized} ");
    let line = ctx
        .notes_md
        .lines()
        .position(|line| format!(" {} ", normalize(line)).contains(&needle))?;
    found.source = QuoteSource::Notes;
    found.note_line = Some(line as i64 + 1);
    Some(found)
}

/// Where a named owner must be mentioned to count: the normalized text of the quote's
/// segments and two on each side (time order), or its notes line.
pub(crate) fn surroundings(quote: &Quote, ctx: &ExtractContext) -> String {
    if quote.source == QuoteSource::Notes {
        let line =
            (quote.note_line).and_then(|n| ctx.notes_md.lines().nth(usize::try_from(n - 1).ok()?));
        return line.map(normalize).unwrap_or_default();
    }
    let span = evidence_text(&quote.text)
        .and_then(|normalized| transcript_matches(&normalized, ctx).into_iter().next());
    let Some(span) = span else {
        return String::new();
    };
    let mut order: Vec<usize> = (0..ctx.segments.len()).collect();
    order.sort_by_key(|&i| ctx.segments[i].start_ms);
    let at = |segment: usize| order.iter().position(|&i| i == segment).unwrap_or(0);
    let (first, last) = (at(span[0]), at(span[span.len() - 1]));
    order[first.saturating_sub(2)..(last + 3).min(order.len())]
        .iter()
        .map(|&i| normalize(&ctx.segments[i].text))
        .collect::<Vec<_>>()
        .join(" ")
}

/// A transcript quote is one known speaker's words only if every occurrence of it,
/// over all the segments it spans, is said by that one speaker. Otherwise "the
/// speaker" of a commitment is a guess.
pub(crate) fn speaker_is_certain(quote: &Quote, ctx: &ExtractContext) -> bool {
    let Some(normalized) = evidence_text(&quote.text) else {
        return false;
    };
    let speakers: HashSet<Option<&str>> = transcript_matches(&normalized, ctx)
        .iter()
        .flatten()
        .map(|&i| ctx.segments[i].speaker_id.as_deref())
        .collect();
    speakers.len() == 1 && !speakers.contains(&None)
}
