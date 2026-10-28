use std::path::{Path, PathBuf};

use clueless_core::extract::eval::{load_fixtures, score, EvalMeeting};
use clueless_core::extract::{
    chunks, locate, normalize, postprocess, ChunkExtraction, Dropped, CHUNK_CHARS, CHUNK_OVERLAP,
};
use clueless_core::model::{NewSuggestion, Quote, QuoteSource};

fn fixtures_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/meetings")
}

fn fixtures() -> Vec<EvalMeeting> {
    load_fixtures(&fixtures_dir()).unwrap()
}

fn fixture(prefix: &str) -> EvalMeeting {
    fixtures()
        .into_iter()
        .find(|m| m.name.starts_with(prefix))
        .unwrap_or_else(|| panic!("no fixture {prefix}"))
}

fn suggestion(quote: &str) -> NewSuggestion {
    NewSuggestion {
        title: quote.into(),
        description_md: None,
        assignee_person_id: None,
        assignee_speaker_id: None,
        due_at: None,
        board_id: None,
        quote: Quote {
            text: quote.into(),
            source: QuoteSource::Transcript,
            segment_id: None,
            speaker_id: None,
            start_ms: None,
            end_ms: None,
            note_line: None,
        },
    }
}

#[test]
fn score_counts_exact_matches() {
    let meeting: EvalMeeting = serde_json::from_value(serde_json::json!({
        "name": "inline",
        "meetingDate": "2026-10-13",
        "language": "sv",
        "people": [{ "name": "Jonas Ek", "me": true }],
        "segments": [[0, "Jag skickar offerten till kunden på fredag. Och jag bokar lokalen till workshopen."]],
        "expected": {
            "tasks": [
                { "quote": "Jag skickar offerten till kunden på fredag" },
                { "quote": "jag bokar lokalen till workshopen" }
            ]
        }
    }))
    .unwrap();
    let predicted = [
        // Shorter than the expected quote: still the same task.
        suggestion("skickar offerten till kunden"),
        // Longer than the expected quote.
        suggestion("Och jag bokar lokalen till workshopen."),
        // A second prediction for the first task does not count twice.
        suggestion("offerten till kunden på fredag"),
    ];
    let report = score(&meeting, &[], &predicted, Dropped::default());
    assert_eq!((report.tasks.predicted, report.tasks.expected), (3, 2));
    assert_eq!(report.tasks.matched, 2);
    assert!((report.tasks.precision - 2.0 / 3.0).abs() < 1e-9);
    assert_eq!(report.tasks.recall, 1.0);
    // Nothing predicted and nothing expected is perfect.
    assert_eq!(
        (report.decisions.precision, report.decisions.recall),
        (1.0, 1.0)
    );
}

fn canned(name: &str) -> Vec<ChunkExtraction> {
    let path = fixtures_dir().join("outputs").join(name);
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap()
}

#[test]
fn canned_outputs_meet_gate() {
    let meeting = fixture("01");
    let (items, suggestions, dropped) = postprocess(&canned("01.outputs.json"), &meeting.context());
    assert_eq!(dropped.quote_not_found, 1, "the invented task");
    let report = score(&meeting, &items, &suggestions, dropped);
    assert_eq!(report.tasks.precision, 1.0, "{report:#?}");
    assert_eq!(report.tasks.recall, 1.0, "{report:#?}");
    assert!(report.decisions.precision >= 0.9, "{report:#?}");
    assert_eq!(
        (report.owner_accuracy, report.due_accuracy),
        (1.0, 1.0),
        "{report:#?}"
    );

    let meeting = fixture("02");
    let (items, suggestions, dropped) = postprocess(&canned("02.outputs.json"), &meeting.context());
    assert!(suggestions.is_empty(), "{suggestions:#?}");
    assert!(
        dropped.quote_not_found >= 2,
        "paraphrased tasks: {dropped:?}"
    );
    let report = score(&meeting, &items, &suggestions, dropped);
    assert_eq!(report.tasks.precision, 1.0);
    assert!(report.decisions.precision >= 0.9, "{report:#?}");
}

#[test]
fn every_fixture_parses_and_quotes_exist() {
    let meetings = fixtures();
    let names: Vec<&str> = meetings.iter().map(|m| &m.name[..2]).collect();
    assert_eq!(names, ["01", "02", "03", "04", "05", "06", "07", "08"]);
    for meeting in &meetings {
        let ctx = meeting.context();
        let turns = meeting.segments.len();
        assert!(
            (15..=40).contains(&turns),
            "{}: {turns} turns",
            meeting.name
        );
        let expected = &meeting.expected;
        let quotes = (expected.decisions.iter().map(|d| &d.quote))
            .chain(expected.questions.iter().map(|q| &q.quote))
            .chain(expected.tasks.iter().map(|t| &t.quote));
        for quote in quotes {
            assert!(
                locate(quote, &ctx).is_some(),
                "{}: quote not found: {quote:?}",
                meeting.name
            );
        }
        for task in &expected.tasks {
            if let Some(board) = &task.board {
                assert!(
                    meeting.boards.contains(board),
                    "{}: board {board}",
                    meeting.name
                );
            }
        }
    }
    assert!(
        fixture("02").expected.tasks.is_empty(),
        "the brainstorm has no tasks"
    );
    assert_eq!(fixture("07").language, "en");
    let long = fixture("08");
    assert!(chunks(&long.context(), CHUNK_CHARS, CHUNK_OVERLAP).len() >= 3);
}

#[test]
fn expected_items_are_unique_quotes() {
    for meeting in fixtures() {
        let expected = &meeting.expected;
        let kinds: [Vec<&str>; 3] = [
            expected
                .decisions
                .iter()
                .map(|d| d.quote.as_str())
                .collect(),
            expected
                .questions
                .iter()
                .map(|q| q.quote.as_str())
                .collect(),
            expected.tasks.iter().map(|t| t.quote.as_str()).collect(),
        ];
        for quotes in kinds {
            for (i, a) in quotes.iter().enumerate() {
                for b in &quotes[i + 1..] {
                    let (a, b) = (format!(" {} ", normalize(a)), format!(" {} ", normalize(b)));
                    assert!(
                        !a.contains(&b) && !b.contains(&a),
                        "{}: two expected items share a quote: {a:?} / {b:?}",
                        meeting.name
                    );
                }
            }
        }
    }
}
