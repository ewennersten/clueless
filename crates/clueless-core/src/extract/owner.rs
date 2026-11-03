use super::quote::{speaker_is_certain, surroundings};
use super::{normalize, ExtractContext};
use crate::model::{Channel, Person, Quote, QuoteSource};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Owner {
    Person(String),
    /// An unnamed system speaker (`meeting_speakers.id`); a person once named.
    Speaker(String),
    Unknown,
}

/// Who a suggested task is for. `"speaker"` (the quote's speaker commits) is the
/// speaker's person (the mic speaker of a remote meeting carries Me), an unnamed
/// speaker (a system or room voice) → the speaker. A name
/// must match exactly one person by display name, first name or alias (any case), and
/// that person must be mentioned: in the quote itself (accepted whoever said it), or
/// only near it (see [`surroundings`]), then not when the quote's certain speaker is
/// another named person. Everything else is
/// `Unknown`: a notes quote, and a quote that spans two speakers or is said again by
/// someone else, have no certain speaker.
pub fn resolve_owner(owner: &str, quote: &Quote, ctx: &ExtractContext) -> Owner {
    let name = normalize(owner);
    if name.is_empty() {
        return Owner::Unknown;
    }
    let speaker = quote
        .speaker_id
        .as_ref()
        .and_then(|id| ctx.speakers.iter().find(|s| &s.id == id));
    // A speaker label ("Talare 2", "Rummet 1") counts as "speaker" only for the quote's
    // own speaker.
    let label = speaker_label(&name);
    let own_label =
        label.is_some() && speaker.is_some_and(|s| label == Some((s.channel, s.ordinal)));
    if label.is_some() && !own_label {
        return Owner::Unknown;
    }
    if name == "speaker" || own_label {
        if quote.source == QuoteSource::Notes || !speaker_is_certain(quote, ctx) {
            return Owner::Unknown;
        }
        return match speaker {
            Some(s) => match &s.person_id {
                Some(person) => Owner::Person(person.clone()),
                None => Owner::Speaker(s.id.clone()),
            },
            None => Owner::Unknown,
        };
    }
    let names = |p: &Person| {
        let full = normalize(&p.display_name);
        let first = full.split(' ').next().unwrap_or_default().to_string();
        let aliases = p.aliases.iter().map(|a| normalize(a));
        [full, first].into_iter().chain(aliases).collect::<Vec<_>>()
    };
    let matches: Vec<&Person> = ctx
        .people
        .iter()
        .filter(|p| names(p).contains(&name))
        .collect();
    let [person] = matches[..] else {
        return Owner::Unknown;
    };
    let mentioned_in = |text: String| {
        let text = format!(" {text} ");
        names(person)
            .iter()
            .any(|n| !n.is_empty() && text.contains(&format!(" {n} ")))
    };
    // Addressed in the quote itself ("Anna, kan du …"): whoever said it.
    if mentioned_in(normalize(&quote.text)) {
        return Owner::Person(person.id.clone());
    }
    let speaker_person = speaker.and_then(|s| s.person_id.as_ref());
    let someone_else_said_it =
        speaker_person.is_some_and(|p| p != &person.id) && speaker_is_certain(quote, ctx);
    if !mentioned_in(surroundings(quote, ctx)) || someone_else_said_it {
        return Owner::Unknown;
    }
    Owner::Person(person.id.clone())
}

/// The channel and ordinal in a normalized "talare 2" / "speaker 2" (system) or
/// "rummet 1" / "room 1" (mic).
fn speaker_label(name: &str) -> Option<(Channel, i64)> {
    let (word, ordinal) = name.split_once(' ')?;
    let channel = match word {
        "talare" | "speaker" => Channel::System,
        "rummet" | "room" => Channel::Mic,
        _ => return None,
    };
    Some((channel, ordinal.parse().ok()?))
}
