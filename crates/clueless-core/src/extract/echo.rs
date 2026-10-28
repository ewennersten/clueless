use std::collections::HashSet;

use super::normalize;
use crate::model::{Channel, FineSegment};

/// A mic line counts as echo when this share of its words is in the system line.
const WORD_OVERLAP: f64 = 0.8;
/// ... and this share of its time lies inside that system line.
const TIME_OVERLAP: f64 = 0.5;
/// Shorter mic lines are never removed: the echo of 1-3 words is cheap noise, a lost
/// "jag tar det" is a lost commitment.
const ECHO_MIN_WORDS: usize = 4;

/// Removes mic segments that the speakers' sound put there: a system segment overlaps
/// the mic segment in time by at least half of it, and at least 80 % of the mic line's
/// words (after `normalize`, at least 4 of them) are in the system text.
pub fn drop_echo(segments: Vec<FineSegment>) -> Vec<FineSegment> {
    let system: Vec<(&FineSegment, HashSet<String>)> = segments
        .iter()
        .filter(|s| s.channel == Channel::System)
        .map(|s| (s, normalize(&s.text).split(' ').map(String::from).collect()))
        .collect();
    let keep: Vec<bool> = segments
        .iter()
        .map(|mic| {
            if mic.channel != Channel::Mic {
                return true;
            }
            let text = normalize(&mic.text);
            let duration = (mic.end_ms - mic.start_ms) as f64;
            let words: HashSet<&str> = text.split(' ').collect();
            if text.split(' ').count() < ECHO_MIN_WORDS || duration <= 0.0 {
                return true;
            }
            !system.iter().any(|(sys, sys_words)| {
                let overlap = (mic.end_ms.min(sys.end_ms) - mic.start_ms.max(sys.start_ms)) as f64;
                let shared = words.iter().filter(|w| sys_words.contains(**w)).count();
                overlap / duration >= TIME_OVERLAP
                    && shared as f64 / words.len() as f64 >= WORD_OVERLAP
            })
        })
        .collect();
    let mut keep = keep.into_iter();
    segments
        .into_iter()
        .filter(|_| keep.next().unwrap_or(true))
        .collect()
}
