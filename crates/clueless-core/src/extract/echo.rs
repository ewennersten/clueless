use std::collections::HashSet;

use super::normalize;
use crate::model::{Channel, FineSegment};

/// A mic line counts as echo when this share of its words is in the system line.
const WORD_OVERLAP: f64 = 0.8;
/// ... and this share of its time lies inside that system line.
const TIME_OVERLAP: f64 = 0.5;

/// Removes mic segments that the speakers' sound put there: a system segment overlaps
/// the mic segment in time by at least half of it, and the mic text is contained in the
/// system text or shares at least 80 % of its words with it (after `normalize`).
pub fn drop_echo(segments: Vec<FineSegment>) -> Vec<FineSegment> {
    let system: Vec<(&FineSegment, String)> = segments
        .iter()
        .filter(|s| s.channel == Channel::System)
        .map(|s| (s, normalize(&s.text)))
        .collect();
    let keep: Vec<bool> = segments
        .iter()
        .map(|mic| {
            if mic.channel != Channel::Mic {
                return true;
            }
            let text = normalize(&mic.text);
            let duration = (mic.end_ms - mic.start_ms) as f64;
            if text.is_empty() || duration <= 0.0 {
                return true;
            }
            !system.iter().any(|(sys, sys_text)| {
                let overlap = (mic.end_ms.min(sys.end_ms) - mic.start_ms.max(sys.start_ms)) as f64;
                overlap / duration >= TIME_OVERLAP && repeats(&text, sys_text)
            })
        })
        .collect();
    let mut keep = keep.into_iter();
    segments
        .into_iter()
        .filter(|_| keep.next().unwrap_or(true))
        .collect()
}

/// `mic` and `system` are normalized.
fn repeats(mic: &str, system: &str) -> bool {
    if format!(" {system} ").contains(&format!(" {mic} ")) {
        return true;
    }
    let words: HashSet<&str> = mic.split(' ').collect();
    let shared = system
        .split(' ')
        .collect::<HashSet<_>>()
        .intersection(&words)
        .count();
    shared as f64 / words.len() as f64 >= WORD_OVERLAP
}
