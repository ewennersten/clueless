//! Pure text work on meeting transcripts (no I/O): normalization, echo removal, and
//! the rules between the model's raw extraction and the database. Nothing without a
//! quote found verbatim in the transcript or the notes gets through; fields the rules
//! cannot resolve stay empty.

mod chunk;
mod dates;
mod echo;
pub mod eval;
mod merge;
mod normalize;
mod owner;
mod quote;
mod raw;

use chrono::NaiveDate;

pub use chunk::{chunks, CHUNK_CHARS, CHUNK_OVERLAP};
pub use dates::resolve_due;
pub use echo::drop_echo;
pub use merge::{dedupe_items, dedupe_tasks};
pub use normalize::normalize;
pub use owner::{resolve_owner, Owner};
pub use quote::locate;
pub use raw::{ChunkExtraction, RawItem, RawTask, SummaryOutput};

use crate::model::{
    Board, Channel, ItemKind, MeetingSpeaker, NewItem, NewSuggestion, Person, Quote, Segment,
};

/// Everything the rules need about one meeting.
#[derive(Debug, Clone)]
pub struct ExtractContext {
    /// The current pass, any order.
    pub segments: Vec<Segment>,
    pub speakers: Vec<MeetingSpeaker>,
    pub notes_md: String,
    pub people: Vec<Person>,
    pub boards: Vec<Board>,
    pub meeting_date: NaiveDate,
    pub me_person_id: String,
    /// The meeting's language ("sv", "en", ...), for due dates.
    pub language: String,
}

/// What `postprocess` threw away, for logs and the evaluation harness.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Dropped {
    pub quote_not_found: usize,
    pub duplicates: usize,
    /// Empty item text or task title.
    pub empty: usize,
}

/// Checks every raw decision, question and task against the transcript and notes,
/// resolves task owner, due date and board, and merges duplicates. Output keeps the
/// model's order (chunk, then position).
pub fn postprocess(
    chunks: &[ChunkExtraction],
    ctx: &ExtractContext,
) -> (Vec<NewItem>, Vec<NewSuggestion>, Dropped) {
    let mut dropped = Dropped::default();
    let mut evidence = |text: &str, quote: &str| -> Option<(String, Quote)> {
        let text = text.trim();
        if text.is_empty() {
            dropped.empty += 1;
            return None;
        }
        let Some(quote) = locate(quote, ctx) else {
            dropped.quote_not_found += 1;
            return None;
        };
        Some((text.to_string(), quote))
    };

    let mut items = Vec::new();
    let mut tasks = Vec::new();
    for chunk in chunks {
        let raw_items = (chunk.decisions.iter().map(|i| (ItemKind::Decision, i)))
            .chain(chunk.questions.iter().map(|i| (ItemKind::Question, i)));
        for (kind, raw) in raw_items {
            if let Some((text, quote)) = evidence(&raw.text, &raw.quote) {
                items.push(NewItem { kind, text, quote });
            }
        }
        for raw in &chunk.tasks {
            let Some((title, quote)) = evidence(&raw.title, &raw.quote) else {
                continue;
            };
            let (assignee_person_id, assignee_speaker_id) =
                match resolve_owner(&raw.owner, &quote, ctx) {
                    // Filled from a named speaker (system or room voice): the speaker
                    // stays, so naming them again later moves the assignee along. Not
                    // the mic's own speaker (Me), which is never renamed.
                    Owner::Person(id) => {
                        let speaker = ctx.speakers.iter().find(|s| {
                            !(s.channel == Channel::Mic && s.ordinal == 0)
                                && quote.speaker_id.as_ref() == Some(&s.id)
                                && s.person_id.as_ref() == Some(&id)
                        });
                        (Some(id), speaker.map(|s| s.id.clone()))
                    }
                    Owner::Speaker(id) => (None, Some(id)),
                    Owner::Unknown => (None, None),
                };
            let board = raw.board.trim().to_lowercase();
            let description = raw.description.trim();
            tasks.push(NewSuggestion {
                title,
                description_md: (!description.is_empty()).then(|| description.to_string()),
                assignee_person_id,
                assignee_speaker_id,
                due_at: resolve_due(&raw.due, ctx.meeting_date, &ctx.language),
                board_id: ctx
                    .boards
                    .iter()
                    .find(|b| b.archived_at.is_none() && b.name.trim().to_lowercase() == board)
                    .map(|b| b.id.clone()),
                quote,
            });
        }
    }

    let found = items.len() + tasks.len();
    let items = dedupe_items(items);
    let tasks = dedupe_tasks(tasks);
    dropped.duplicates = found - items.len() - tasks.len();
    (items, tasks, dropped)
}
