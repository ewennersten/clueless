//! Instructions for the summary model: in English, with the answer in the meeting's
//! language. Swedish meetings are never translated.

use clueless_core::model::{Board, Person};

fn language_name(code: &str) -> String {
    match code {
        "sv" => "Swedish".into(),
        "en" => "English".into(),
        other => format!("the language with ISO code \"{other}\""),
    }
}

/// The system prompt for one chunk of the transcript (`Shape::Chunk`).
pub fn extract(language: &str, people: &[Person], boards: &[Board]) -> String {
    let lang = language_name(language);
    let examples = examples(language);
    let people: Vec<String> = people
        .iter()
        .map(|p| match p.aliases.is_empty() {
            true => p.display_name.clone(),
            false => format!("{} (also: {})", p.display_name, p.aliases.join(", ")),
        })
        .collect();
    let boards: Vec<String> = boards
        .iter()
        .filter(|b| b.archived_at.is_none())
        .map(|b| b.name.clone())
        .collect();
    let list = |names: Vec<String>| match names.is_empty() {
        true => "(none)".to_string(),
        false => names.join("; "),
    };
    format!(
        r#"You extract decisions, open questions and tasks from one part of a meeting. Each transcript line is "[mm:ss] Name: text". Notes the user wrote follow "Anteckningar:".

Answer with JSON only, in the required shape. Write "summary", "text", "title" and "description" in {lang}. Never translate.

Evidence
- Every decision, question and task has a "quote": words copied character for character from the text of one transcript line (never the time stamp or the name) or from one line of the notes.
- Never paraphrase, translate, shorten inside or correct the quote. Copy a full clause, typically 6 words or more, long enough to be unique in the meeting.
- Only what was said or written. If you cannot quote it, leave it out.

Tasks
- One task per commitment: someone commits to doing something, or is explicitly given the work. Tasks are for everyone in the meeting, not only the user.
- Vague talk without a commitment gives no task: {vague}.
- "title": the work in a few words, in {lang}.
- "description": "" unless the quote holds details the title lacks.
- "owner": "speaker" only when the person saying the quote commits themselves ({self_commit}), whatever name their line shows (also "Talare 2"); a name from People only when that person is explicitly given the work by name; otherwise "". Never a speaker label.
- "due": only a date or weekday, copied as it was said in the meeting, in {lang}{due_examples}; otherwise "".
- "board": a name from Boards only when the topic clearly matches it; otherwise "".

Decisions: only explicit agreements ({decision}).
Open questions: only questions asked in the meeting that were left unanswered.

"summary": 2–4 sentences on what this part covered, in {lang}, with nothing that is not in the text. {SUMMARY_RULE}

When nothing qualifies, return empty lists. An empty list is better than a guess.

People: {people}
Boards: {boards}"#,
        people = list(people),
        boards = list(boards),
        due_examples = due_examples(language),
        vague = examples.vague,
        self_commit = examples.self_commit,
        decision = examples.decision,
    )
}

/// Example phrases in the meeting's language, so the model never sees Swedish cues in
/// an English meeting (or the reverse). Other languages get the English ones.
struct Examples {
    vague: &'static str,
    self_commit: &'static str,
    decision: &'static str,
}

fn examples(language: &str) -> Examples {
    match language {
        "sv" => Examples {
            vague: r#""vi borde kanske…", "det vore bra om…", "man skulle kunna…""#,
            self_commit: r#""jag tar det", "jag skickar…""#,
            decision: r#""vi bestämmer att…", "då kör vi på…""#,
        },
        _ => Examples {
            vague: r#""maybe we should…", "it would be good if…", "one could…""#,
            self_commit: r#""I'll handle it", "I'll write up…""#,
            decision: r#""we've decided to…", "so that's settled:…""#,
        },
    }
}

/// Examples in the meeting's language only: a model shown "4 november" in an English
/// meeting copies the Swedish form.
fn due_examples(language: &str) -> &'static str {
    match language {
        "sv" => r#" ("på fredag", "den 4 november")"#,
        "en" => r#" ("on Friday", "by November 4")"#,
        _ => "",
    }
}

/// The summary is the one output without a quote check, so it must not upgrade talk
/// into decisions or assignments.
const SUMMARY_RULE: &str = "Describe what was discussed. Say that something was decided, agreed or assigned only when the text explicitly says so; never turn a suggestion or a question into a decision.";

/// The system prompt that joins the parts' summaries (`Shape::Summary`).
pub fn summarize(language: &str) -> String {
    let lang = language_name(language);
    format!(
        r#"You write the summary of a whole meeting from the summaries of its parts, given in order. Write 2–4 sentences in {lang}. Never translate. Use only what the part summaries say: no new facts, names, dates or numbers. {SUMMARY_RULE} Answer with JSON only: {{"summary": "..."}}."#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(name: &str, aliases: &[&str]) -> Person {
        Person {
            id: name.into(),
            display_name: name.into(),
            organization: None,
            email: None,
            aliases: aliases.iter().map(|a| a.to_string()).collect(),
            notes: None,
            is_me: false,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn extract_prompt_names_people_boards_and_language() {
        let prompt = extract("sv", &[person("Anna Berg", &["Annie"]), person("Karl", &[])], &[]);
        assert!(prompt.contains("in Swedish"));
        assert!(prompt.contains("People: Anna Berg (also: Annie); Karl"));
        assert!(prompt.contains("Boards: (none)"));
        assert!(prompt.contains("character for character"));
        assert!(summarize("en").contains("in English"));
    }

    #[test]
    fn due_examples_are_in_the_meeting_language() {
        let en = extract("en", &[], &[]);
        assert!(en.contains(r#"("on Friday", "by November 4")"#));
        for swedish in ["på fredag", "november\"", "vi borde", "jag tar det", "vi bestämmer"] {
            assert!(!en.contains(swedish), "{swedish}");
        }
        assert!(en.contains("maybe we should") && en.contains("I'll handle it") && en.contains("we've decided to"));
        let sv = extract("sv", &[], &[]);
        assert!(sv.contains(r#"("på fredag", "den 4 november")"#));
        assert!(sv.contains("vi borde kanske") && sv.contains("jag tar det") && sv.contains("vi bestämmer att"));
        for english in ["on Friday", "maybe we should", "I'll handle it", "we've decided to"] {
            assert!(!sv.contains(english), "{english}");
        }
    }

    #[test]
    fn summaries_never_present_talk_as_decided() {
        assert!(SUMMARY_RULE.contains("never turn a suggestion or a question into a decision"));
        assert!(extract("sv", &[], &[]).contains(SUMMARY_RULE));
        assert!(summarize("sv").contains(SUMMARY_RULE));
    }
}
