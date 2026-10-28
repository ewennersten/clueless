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
    if name == "speaker" {
        if quote.source == QuoteSource::Notes || !speaker_is_certain(quote, ctx) {
            return Owner::Unknown;
        }
        let speaker = quote
            .speaker_id
            .as_ref()
            .and_then(|id| ctx.speakers.iter().find(|s| &s.id == id));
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
