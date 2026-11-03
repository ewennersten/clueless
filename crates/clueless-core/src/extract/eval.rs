//! The evaluation harness: synthetic meetings with hand-labelled decisions, open
//! questions and tasks (`tests/fixtures/meetings`), and the precision/recall of an
//! extraction against them. Precision is the gate: an invented task is worse than a
//! missed one.

use std::cmp::Reverse;
use std::path::Path;

use chrono::NaiveDate;
use serde::Deserialize;

use super::{normalize, Dropped, ExtractContext};
use crate::model::{
    Board, Channel, ItemKind, MeetingSpeaker, NewItem, NewSuggestion, Pass, Person, Segment,
};

/// One synthetic meeting (`NN-name.meeting.json`).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EvalMeeting {
    pub name: String,
    pub meeting_date: NaiveDate,
    pub language: String,
    /// The people registry; exactly one is `me`.
    pub people: Vec<EvalPerson>,
    #[serde(default)]
    pub boards: Vec<String>,
    /// Every system speaker (ordinal 1..n) the segments use; the mic is always Me.
    #[serde(default)]
    pub speakers: Vec<EvalSpeaker>,
    pub segments: Vec<EvalSegment>,
    #[serde(default)]
    pub notes_md: String,
    pub expected: Expected,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvalPerson {
    pub name: String,
    #[serde(default)]
    pub aliases: Vec<String>,
    #[serde(default)]
    pub me: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvalSpeaker {
    pub ordinal: i64,
    /// The person this speaker was named as in "Who's who?"; `None` stays "Talare n".
    #[serde(default)]
    pub person: Option<String>,
}

/// `[speaker ordinal, text]`: 0 is the mic (Me), 1..n the system speakers.
#[derive(Debug, Clone, Deserialize)]
pub struct EvalSegment(pub i64, pub String);

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Expected {
    #[serde(default)]
    pub decisions: Vec<ExpectedItem>,
    #[serde(default)]
    pub questions: Vec<ExpectedItem>,
    #[serde(default)]
    pub tasks: Vec<ExpectedTask>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExpectedItem {
    pub quote: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExpectedTask {
    pub quote: String,
    /// A person's display name, or "Talare n" for an unnamed speaker.
    #[serde(default)]
    pub owner: Option<String>,
    /// `YYYY-MM-DD`.
    #[serde(default)]
    pub due: Option<String>,
    #[serde(default)]
    pub board: Option<String>,
}

fn person_id(name: &str) -> String {
    format!("person-{}", normalize(name).replace(' ', "-"))
}

fn speaker_id(ordinal: i64) -> String {
    format!("speaker-{ordinal}")
}

impl EvalMeeting {
    /// The meeting as the app would hand it to the extraction rules.
    pub fn context(&self) -> ExtractContext {
        let meeting_id = format!("meeting-{}", self.name);
        let people = self
            .people
            .iter()
            .map(|p| Person {
                id: person_id(&p.name),
                display_name: p.name.clone(),
                organization: None,
                email: None,
                aliases: p.aliases.clone(),
                notes: None,
                is_me: p.me,
                created_at: String::new(),
                updated_at: String::new(),
            })
            .collect();
        let speaker = |channel, ordinal, person: Option<&String>| MeetingSpeaker {
            id: speaker_id(ordinal),
            meeting_id: meeting_id.clone(),
            channel,
            ordinal,
            person_id: person.map(|n| person_id(n)),
            lines: Vec::new(),
        };
        // The mic speaker carries the Me person, as in a remote meeting.
        let me = self.people.iter().find(|p| p.me).map(|p| &p.name);
        let mut speakers = vec![speaker(Channel::Mic, 0, me)];
        speakers.extend(
            (self.speakers.iter()).map(|s| speaker(Channel::System, s.ordinal, s.person.as_ref())),
        );
        // About 15 characters a second of speech.
        let mut start_ms = 0;
        let segments = (self.segments.iter().enumerate())
            .map(|(i, EvalSegment(ordinal, text))| {
                let end_ms = start_ms + 1_000 + text.chars().count() as i64 * 65;
                let segment = Segment {
                    id: format!("segment-{i}"),
                    meeting_id: meeting_id.clone(),
                    speaker_id: Some(speaker_id(*ordinal)),
                    channel: if *ordinal == 0 {
                        Channel::Mic
                    } else {
                        Channel::System
                    },
                    pass: Pass::Fine,
                    start_ms,
                    end_ms,
                    text: text.clone(),
                };
                start_ms = end_ms + 400;
                segment
            })
            .collect();
        let boards = (self.boards.iter().enumerate())
            .map(|(i, name)| Board {
                id: format!("board-{i}"),
                name: name.clone(),
                color_key: "cobalt".into(),
                position: format!("a{i}"),
                archived_at: None,
                created_at: String::new(),
                updated_at: String::new(),
            })
            .collect();
        ExtractContext {
            segments,
            speakers,
            notes_md: self.notes_md.clone(),
            people,
            boards,
            meeting_date: self.meeting_date,
            me_person_id: person_id(me.map_or("me", |n| n.as_str())),
            language: self.language.clone(),
        }
    }

    /// The fixture's people, speakers and boards refer to each other consistently.
    fn check(&self) -> Result<(), String> {
        let known = |name: &str| self.people.iter().any(|p| p.name == name);
        if self.people.iter().filter(|p| p.me).count() != 1 {
            return Err("exactly one person must be `me`".into());
        }
        if let Some(s) = (self.speakers.iter()).find(|s| s.ordinal < 1) {
            return Err(format!(
                "system speaker ordinal {} (they start at 1)",
                s.ordinal
            ));
        }
        if let Some(name) =
            (self.speakers.iter()).find_map(|s| s.person.as_ref().filter(|n| !known(n)))
        {
            return Err(format!("speaker person {name:?} is not in people"));
        }
        if let Some(EvalSegment(n, _)) = (self.segments.iter())
            .find(|EvalSegment(n, _)| *n != 0 && !self.speakers.iter().any(|s| s.ordinal == *n))
        {
            return Err(format!("segment speaker {n} is not in speakers"));
        }
        Ok(())
    }
}

/// Every `*.meeting.json` in `dir`, by file name.
pub fn load_fixtures(dir: &Path) -> Result<Vec<EvalMeeting>, String> {
    let mut paths: Vec<_> = std::fs::read_dir(dir)
        .map_err(|e| format!("{}: {e}", dir.display()))?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| p.to_string_lossy().ends_with(".meeting.json"))
        .collect();
    paths.sort();
    paths
        .iter()
        .map(|path| {
            let text =
                std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
            let meeting: EvalMeeting =
                serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
            meeting
                .check()
                .map_err(|e| format!("{}: {e}", path.display()))?;
            Ok(meeting)
        })
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Scores {
    pub precision: f64,
    pub recall: f64,
    pub predicted: usize,
    pub expected: usize,
    pub matched: usize,
}

impl Scores {
    /// Nothing predicted is precise (recall carries a miss); nothing expected is
    /// fully recalled.
    pub fn new(matched: usize, predicted: usize, expected: usize) -> Self {
        let ratio = |n: usize, d: usize| if d == 0 { 1.0 } else { n as f64 / d as f64 };
        Self {
            precision: ratio(matched, predicted),
            recall: ratio(matched, expected),
            predicted,
            expected,
            matched,
        }
    }
}

/// `owner_accuracy` and `due_accuracy` are over **all matched tasks** (1.0 when none
/// matched): a task counts as correct only when the prediction equals the label, and
/// a label without owner/due is correct only when the prediction is empty too, so an
/// invented assignee or date counts against the model.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Report {
    pub tasks: Scores,
    pub decisions: Scores,
    pub questions: Scores,
    pub owner_accuracy: f64,
    pub due_accuracy: f64,
    pub owner_correct: usize,
    pub due_correct: usize,
    pub dropped: Dropped,
}

impl Report {
    fn new(
        [tasks, decisions, questions]: [Scores; 3],
        owner_correct: usize,
        due_correct: usize,
        dropped: Dropped,
    ) -> Self {
        let accuracy = |n: usize| match tasks.matched {
            0 => 1.0,
            m => n as f64 / m as f64,
        };
        Self {
            tasks,
            decisions,
            questions,
            owner_accuracy: accuracy(owner_correct),
            due_accuracy: accuracy(due_correct),
            owner_correct,
            due_correct,
            dropped,
        }
    }

    /// Micro-averaged over all fixtures: the counts are summed, then divided.
    pub fn total(reports: &[Report]) -> Report {
        let sum = |f: fn(&Report) -> Scores| {
            let all = reports.iter().map(f);
            let (m, p, e) = all.fold((0, 0, 0), |(m, p, e), s| {
                (m + s.matched, p + s.predicted, e + s.expected)
            });
            Scores::new(m, p, e)
        };
        let dropped = reports.iter().fold(Dropped::default(), |d, r| Dropped {
            quote_not_found: d.quote_not_found + r.dropped.quote_not_found,
            duplicates: d.duplicates + r.dropped.duplicates,
            empty: d.empty + r.dropped.empty,
        });
        Report::new(
            [sum(|r| r.tasks), sum(|r| r.decisions), sum(|r| r.questions)],
            reports.iter().map(|r| r.owner_correct).sum(),
            reports.iter().map(|r| r.due_correct).sum(),
            dropped,
        )
    }
}

/// Pairs (expected, predicted) whose normalized quotes contain one another on word
/// boundaries; each side is used at most once, longest overlap first.
fn matching(expected: &[&str], predicted: &[&str]) -> Vec<(usize, usize)> {
    let pad = |q: &&str| format!(" {} ", normalize(q));
    let (expected, predicted): (Vec<String>, Vec<String>) = (
        expected.iter().map(pad).collect(),
        predicted.iter().map(pad).collect(),
    );
    let mut pairs: Vec<(usize, usize, usize)> = Vec::new();
    for (i, e) in expected.iter().enumerate() {
        for (j, p) in predicted.iter().enumerate() {
            if e.contains(p.as_str()) || p.contains(e.as_str()) {
                pairs.push((i, j, e.len().min(p.len())));
            }
        }
    }
    pairs.sort_by_key(|&(_, _, overlap)| Reverse(overlap));
    let (mut used_e, mut used_p) = (vec![false; expected.len()], vec![false; predicted.len()]);
    let mut out = Vec::new();
    for (i, j, _) in pairs {
        if !used_e[i] && !used_p[j] {
            (used_e[i], used_p[j]) = (true, true);
            out.push((i, j));
        }
    }
    out
}

/// How the extraction (after `postprocess`) did against the meeting's labels.
pub fn score(
    meeting: &EvalMeeting,
    items: &[NewItem],
    suggestions: &[NewSuggestion],
    dropped: Dropped,
) -> Report {
    let expected = &meeting.expected;
    let items_score = |kind: ItemKind, labels: &[ExpectedItem]| {
        let predicted: Vec<&str> = (items.iter().filter(|i| i.kind == kind))
            .map(|i| i.quote.text.as_str())
            .collect();
        let labels: Vec<&str> = labels.iter().map(|l| l.quote.as_str()).collect();
        let matched = matching(&labels, &predicted).len();
        Scores::new(matched, predicted.len(), labels.len())
    };

    let labels: Vec<&str> = expected.tasks.iter().map(|t| t.quote.as_str()).collect();
    let predicted: Vec<&str> = suggestions.iter().map(|s| s.quote.text.as_str()).collect();
    let pairs = matching(&labels, &predicted);
    let ctx = meeting.context();
    let owner = |s: &NewSuggestion| -> Option<String> {
        if let Some(id) = &s.assignee_person_id {
            return ctx
                .people
                .iter()
                .find(|p| &p.id == id)
                .map(|p| p.display_name.clone());
        }
        let id = s.assignee_speaker_id.as_ref()?;
        let speaker = ctx.speakers.iter().find(|sp| &sp.id == id)?;
        Some(format!("Talare {}", speaker.ordinal))
    };
    let same = |a: Option<&str>, b: Option<&str>| a.map(normalize) == b.map(normalize);
    let (mut owner_correct, mut due_correct) = (0, 0);
    for &(e, p) in &pairs {
        let (label, prediction) = (&expected.tasks[e], &suggestions[p]);
        owner_correct += usize::from(same(label.owner.as_deref(), owner(prediction).as_deref()));
        due_correct += usize::from(same(label.due.as_deref(), prediction.due_at.as_deref()));
    }

    Report::new(
        [
            Scores::new(pairs.len(), predicted.len(), labels.len()),
            items_score(ItemKind::Decision, &expected.decisions),
            items_score(ItemKind::Question, &expected.questions),
        ],
        owner_correct,
        due_correct,
        dropped,
    )
}
