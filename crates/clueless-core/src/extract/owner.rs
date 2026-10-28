use super::quote::speaker_is_certain;
use super::{normalize, ExtractContext};
use crate::model::{Channel, Quote, QuoteSource};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Owner {
    Person(String),
    /// An unnamed system speaker (`meeting_speakers.id`); a person once named.
    Speaker(String),
    Unknown,
}

/// Who a suggested task is for. `"speaker"` (the quote's speaker commits) is the mic
/// → Me, a named system speaker → that person, an unnamed one → the speaker. A name
/// must match exactly one person by display name, first name or alias (any case).
/// Everything else is `Unknown`: a notes quote, and a quote that spans two speakers
/// or is said again by someone else, have no certain speaker.
pub fn resolve_owner(owner: &str, quote: &Quote, ctx: &ExtractContext) -> Owner {
    let name = normalize(owner);
    if name.is_empty() {
        return Owner::Unknown;
    }
    let speaker = quote
        .speaker_id
        .as_ref()
        .and_then(|id| ctx.speakers.iter().find(|s| &s.id == id));
    // A speaker label ("Talare 2") counts as "speaker" only for the quote's own speaker.
    let label = speaker_label(&name);
    let own_label = label.is_some()
        && speaker.is_some_and(|s| s.channel == Channel::System && label == Some(s.ordinal));
    if label.is_some() && !own_label {
        return Owner::Unknown;
    }
    if name == "speaker" || own_label {
        if quote.source == QuoteSource::Notes || !speaker_is_certain(quote, ctx) {
            return Owner::Unknown;
        }
        return match speaker {
            Some(s) if s.channel == Channel::Mic => Owner::Person(ctx.me_person_id.clone()),
            Some(s) => match &s.person_id {
                Some(person) => Owner::Person(person.clone()),
                None => Owner::Speaker(s.id.clone()),
            },
            None => Owner::Unknown,
        };
    }
    let matches: Vec<&str> = ctx
        .people
        .iter()
        .filter(|p| {
            let full = normalize(&p.display_name);
            full == name
                || full.split(' ').next() == Some(name.as_str())
                || p.aliases.iter().any(|a| normalize(a) == name)
        })
        .map(|p| p.id.as_str())
        .collect();
    match matches[..] {
        [id] => Owner::Person(id.to_string()),
        _ => Owner::Unknown,
    }
}

/// The ordinal in a normalized "talare 2" / "speaker 2".
fn speaker_label(name: &str) -> Option<i64> {
    match name.split_once(' ')? {
        ("talare" | "speaker", ordinal) => ordinal.parse().ok(),
        _ => None,
    }
}
