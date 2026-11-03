use chrono::NaiveDate;
use clueless_core::extract::{
    chunks, drop_echo, locate, normalize, postprocess, resolve_due, resolve_owner, ChunkExtraction,
    ExtractContext, Owner, RawItem, RawTask,
};
use clueless_core::model::{
    Board, Channel, FineSegment, ItemKind, MeetingSpeaker, Pass, Person, QuoteSource, Segment,
};

fn seg(channel: Channel, start_ms: i64, end_ms: i64, text: &str) -> FineSegment {
    FineSegment {
        channel,
        speaker: None,
        start_ms,
        end_ms,
        text: text.into(),
    }
}

#[test]
fn normalize_keeps_swedish_letters() {
    assert_eq!(normalize("Öppna Frågor, nu!"), "öppna frågor nu");
    assert_eq!(normalize("  Hej,\n\tvärlden — ÅÄÖ  "), "hej världen åäö");
}

#[test]
fn drop_echo_removes_duplicated_mic_line() {
    let kept = drop_echo(vec![
        seg(
            Channel::System,
            1_000,
            6_000,
            "Vi behöver skicka offerten till kunden före fredag.",
        ),
        // The mic hears the same words a little later and shorter.
        seg(
            Channel::Mic,
            1_500,
            5_500,
            "vi behöver skicka offerten till kunden, före fredag",
        ),
        // Transcribed differently: 4 of 5 words (80 %) are the system's.
        seg(
            Channel::Mic,
            1_200,
            5_800,
            "vi behöver skicka offerten idag",
        ),
        // Only 2 of 5 words.
        seg(Channel::Mic, 1_200, 5_800, "vi mejlar den nya offerten"),
    ]);
    assert_eq!(kept.len(), 2, "{kept:?}");
    assert_eq!(kept[0].channel, Channel::System);
    assert_eq!(kept[1].text, "vi mejlar den nya offerten");
}

#[test]
fn drop_echo_keeps_real_mic_speech() {
    let input = vec![
        seg(
            Channel::System,
            1_000,
            6_000,
            "Vi behöver skicka offerten till kunden före fredag.",
        ),
        // Same time, different words: the user talking over the other side.
        seg(
            Channel::Mic,
            1_000,
            6_000,
            "jag tar det och mejlar den i eftermiddag",
        ),
        // Same words, but far from the system line in time.
        seg(
            Channel::Mic,
            20_000,
            25_000,
            "vi behöver skicka offerten till kunden före fredag",
        ),
        // Overlaps less than half of the mic line.
        seg(
            Channel::Mic,
            5_000,
            15_000,
            "vi behöver skicka offerten till kunden före fredag",
        ),
        // Another system speaker's line is never dropped.
        seg(Channel::System, 7_000, 9_000, "okej"),
    ];
    assert_eq!(drop_echo(input.clone()).len(), input.len());
}

#[test]
fn drop_echo_ignores_empty_mic_text() {
    let input = vec![
        seg(Channel::System, 0, 5_000, "hej"),
        seg(Channel::Mic, 0, 5_000, "..."),
    ];
    assert_eq!(drop_echo(input).len(), 2);
}

#[test]
fn short_mic_commitment_is_kept_during_long_system_turn() {
    let long = "okej då är vi överens om att jag tar det här och du skickar offerten \
                men vem tar det sista som är kvar i listan och när blir det klart";
    let input = vec![
        seg(Channel::System, 0, 30_000, long),
        // 3 words, all in the system line: a commitment, not an echo.
        seg(Channel::Mic, 10_000, 13_000, "Jag tar det."),
    ];
    assert_eq!(drop_echo(input).len(), 2);

    // From 4 words on, the same line is an echo.
    let input = vec![
        seg(Channel::System, 0, 30_000, long),
        seg(Channel::Mic, 10_000, 13_000, "jag tar det här"),
    ];
    assert_eq!(drop_echo(input).len(), 1);
}

// ---------------------------------------------------------------------------
// Extraction rules
// ---------------------------------------------------------------------------

fn date(y: i32, m: u32, d: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(y, m, d).unwrap()
}

fn person(id: &str, name: &str, aliases: &[&str], is_me: bool) -> Person {
    Person {
        id: id.into(),
        display_name: name.into(),
        organization: None,
        email: None,
        aliases: aliases.iter().map(|a| a.to_string()).collect(),
        notes: None,
        is_me,
        created_at: String::new(),
        updated_at: String::new(),
    }
}

fn speaker(id: &str, channel: Channel, ordinal: i64, person_id: Option<&str>) -> MeetingSpeaker {
    MeetingSpeaker {
        id: id.into(),
        meeting_id: "m".into(),
        channel,
        ordinal,
        person_id: person_id.map(String::from),
        lines: vec![],
    }
}

fn segment(id: &str, speaker: Option<&str>, start_ms: i64, end_ms: i64, text: &str) -> Segment {
    Segment {
        id: id.into(),
        meeting_id: "m".into(),
        speaker_id: speaker.map(String::from),
        channel: if speaker.is_some_and(|s| s.starts_with("sp-mic") || s.starts_with("sp-room")) {
            Channel::Mic
        } else {
            Channel::System
        },
        pass: Pass::Fine,
        start_ms,
        end_ms,
        text: text.into(),
    }
}

fn board(id: &str, name: &str, archived: bool) -> Board {
    Board {
        id: id.into(),
        name: name.into(),
        color_key: "blue".into(),
        position: "a0".into(),
        archived_at: archived.then(|| "2026-01-01T00:00:00.000Z".into()),
        created_at: String::new(),
        updated_at: String::new(),
    }
}

/// A Tuesday meeting: Me on the mic (the mic speaker carries the Me person), Karl as
/// "Talare 1", an unnamed "Talare 2".
fn ctx() -> ExtractContext {
    ExtractContext {
        segments: vec![
            segment("s1", Some("sp-mic"), 0, 4_000, "Okej, då kör vi igång."),
            segment(
                "s2",
                Some("sp-1"),
                4_000,
                9_000,
                "Vi bestämmer att lanseringen flyttas till november.",
            ),
            segment(
                "s3",
                Some("sp-2"),
                9_000,
                14_000,
                "Någon måste skicka offerten",
            ),
            segment(
                "s4",
                Some("sp-2"),
                14_000,
                18_000,
                "till kunden före fredag.",
            ),
            segment("s5", Some("sp-mic"), 18_000, 21_000, "Jag tar det."),
            segment(
                "s6",
                Some("sp-1"),
                21_000,
                26_000,
                "Vem startar budgetarbetet egentligen?",
            ),
            segment("s7", None, 26_000, 30_000, "Tack för idag allihop"),
            segment("s8", Some("sp-mic"), 30_000, 32_000, "Jag tar det!"),
        ],
        speakers: vec![
            speaker("sp-mic", Channel::Mic, 0, Some("p-me")),
            speaker("sp-1", Channel::System, 1, Some("p-karl")),
            speaker("sp-2", Channel::System, 2, None),
        ],
        notes_md: "# Möte\n- Ring leverantören om priset\n- Boka lokal till workshop".into(),
        people: vec![
            person("p-me", "Elias Wennersten", &[], true),
            person("p-anna", "Anna Berg", &["Annie"], false),
            person("p-anna2", "Anna Lind", &[], false),
            person("p-karl", "Karl Svensson", &["Kalle"], false),
        ],
        boards: vec![
            board("b-sales", "Försäljning", false),
            board("b-old", "Arkiv", true),
        ],
        meeting_date: date(2026, 10, 20),
        me_person_id: "p-me".into(),
        language: "sv".into(),
    }
}

fn task(title: &str, owner: &str, due: &str, board: &str, quote: &str) -> RawTask {
    RawTask {
        title: title.into(),
        description: String::new(),
        owner: owner.into(),
        due: due.into(),
        board: board.into(),
        quote: quote.into(),
    }
}

fn chunk(tasks: Vec<RawTask>) -> ChunkExtraction {
    ChunkExtraction {
        summary: String::new(),
        decisions: vec![],
        questions: vec![],
        tasks,
    }
}

#[test]
fn invented_quote_is_dropped() {
    let (items, tasks, dropped) = postprocess(
        &[ChunkExtraction {
            summary: String::new(),
            decisions: vec![RawItem {
                text: "Tre nya utvecklare anställs".into(),
                quote: "vi anställer tre nya utvecklare".into(),
            }],
            questions: vec![],
            tasks: vec![
                task(
                    "Anställ utvecklare",
                    "",
                    "",
                    "",
                    "vi ska anställa tre nya utvecklare",
                ),
                task("Skicka offerten", "", "", "", "skicka offerten till kunden"),
            ],
        }],
        &ctx(),
    );
    assert!(items.is_empty());
    assert_eq!(tasks.len(), 1);
    assert_eq!(tasks[0].title, "Skicka offerten");
    assert_eq!(dropped.quote_not_found, 2);
    assert_eq!(dropped.duplicates, 0);
}

#[test]
fn quote_spanning_two_segments_is_found() {
    let q = locate("måste skicka offerten till kunden", &ctx()).unwrap();
    assert_eq!(q.source, QuoteSource::Transcript);
    assert_eq!(q.segment_id.as_deref(), Some("s3"));
    assert_eq!(q.speaker_id.as_deref(), Some("sp-2"));
    assert_eq!((q.start_ms, q.end_ms), (Some(9_000), Some(18_000)));
    assert_eq!(q.note_line, None);
    // Across two speakers too: first segment's speaker, last segment's end.
    let q = locate("flyttas till november någon måste", &ctx()).unwrap();
    assert_eq!(q.segment_id.as_deref(), Some("s2"));
    assert_eq!(q.speaker_id.as_deref(), Some("sp-1"));
    assert_eq!((q.start_ms, q.end_ms), (Some(4_000), Some(14_000)));
}

#[test]
fn quote_with_different_punctuation_and_case_is_found() {
    for quote in [
        "VI BESTÄMMER att lanseringen... flyttas!",
        "  vi bestämmer, att lanseringen flyttas till november ",
        "Lanseringen flyttas till November.",
    ] {
        let q = locate(quote, &ctx()).unwrap_or_else(|| panic!("{quote}"));
        assert_eq!(q.segment_id.as_deref(), Some("s2"), "{quote}");
        assert_eq!(q.text, quote.trim());
    }
}

#[test]
fn two_word_quote_is_rejected() {
    for (quote, found) in [
        ("jag tar", false),
        ("Tar det!", false),
        ("", false),
        ("jag tar det", true),
    ] {
        assert_eq!(locate(quote, &ctx()).is_some(), found, "{quote:?}");
    }
}

#[test]
fn quote_matches_whole_words_only() {
    // "tar" is inside "startar", not a word of its own.
    assert!(locate("tar budgetarbetet egentligen", &ctx()).is_none());
    assert!(locate("startar budgetarbetet egentligen", &ctx()).is_some());
    assert!(locate("skicka offerten till kund", &ctx()).is_none());
}

#[test]
fn repeated_quote_takes_first_occurrence() {
    let q = locate("Jag tar det", &ctx()).unwrap();
    assert_eq!(q.segment_id.as_deref(), Some("s5"));
}

#[test]
fn notes_quote_records_line() {
    let q = locate("ring leverantören om priset", &ctx()).unwrap();
    assert_eq!(q.source, QuoteSource::Notes);
    assert_eq!(q.note_line, Some(2));
    assert_eq!(q.segment_id, None);
    assert_eq!(q.speaker_id, None);
    assert_eq!((q.start_ms, q.end_ms), (None, None));
    // Notes are matched per line, never across lines.
    assert!(locate("om priset boka lokal", &ctx()).is_none());
}

#[test]
fn due_weekday_resolves_to_next_occurrence() {
    let tue = date(2026, 10, 20);
    for (said, want) in [
        ("fredag", "2026-10-23"),
        ("på fredag", "2026-10-23"),
        ("Fredag", "2026-10-23"),
        ("tisdag", "2026-10-27"),
        ("måndag", "2026-10-26"),
        ("onsdag", "2026-10-21"),
        ("söndag", "2026-10-25"),
        ("idag", "2026-10-20"),
        ("i dag", "2026-10-20"),
        ("imorgon", "2026-10-21"),
        ("i morgon", "2026-10-21"),
        ("i övermorgon", "2026-10-22"),
        ("övermorgon", "2026-10-22"),
    ] {
        assert_eq!(
            resolve_due(said, tue, "sv").as_deref(),
            Some(want),
            "{said}"
        );
    }
    for (said, want) in [
        ("friday", "2026-10-23"),
        ("on Tuesday", "2026-10-27"),
        ("today", "2026-10-20"),
        ("tomorrow", "2026-10-21"),
        ("the day after tomorrow", "2026-10-22"),
    ] {
        assert_eq!(
            resolve_due(said, tue, "en").as_deref(),
            Some(want),
            "{said}"
        );
    }
}

#[test]
fn swedish_due_words_resolve_in_an_english_meeting() {
    let tue = date(2026, 10, 20);
    for (said, want) in [
        ("på fredag", "2026-10-23"),
        ("fredag", "2026-10-23"),
        ("imorgon", "2026-10-21"),
        ("senast på onsdag", "2026-10-21"),
    ] {
        assert_eq!(
            resolve_due(said, tue, "en").as_deref(),
            Some(want),
            "{said}"
        );
    }
    // And the other way round.
    for (said, want) in [("on Friday", "2026-10-23"), ("tomorrow", "2026-10-21")] {
        assert_eq!(
            resolve_due(said, tue, "sv").as_deref(),
            Some(want),
            "{said}"
        );
    }
    // Numeric day/month stays Swedish-only.
    assert_eq!(resolve_due("4/11", tue, "en"), None);
}

#[test]
fn due_explicit_date() {
    let tue = date(2026, 10, 20);
    for (said, want) in [
        ("4 nov", "2026-11-04"),
        ("4 nov.", "2026-11-04"),
        ("4 november", "2026-11-04"),
        ("den 4 november", "2026-11-04"),
        ("4/11", "2026-11-04"),
        ("2026-11-04", "2026-11-04"),
        ("31 dec", "2026-12-31"),
        ("1 maj", "2027-05-01"),
    ] {
        assert_eq!(
            resolve_due(said, tue, "sv").as_deref(),
            Some(want),
            "{said}"
        );
    }
    for (said, want) in [
        ("Nov 4", "2026-11-04"),
        ("4 November", "2026-11-04"),
        ("2026-11-04", "2026-11-04"),
    ] {
        assert_eq!(
            resolve_due(said, tue, "en").as_deref(),
            Some(want),
            "{said}"
        );
    }
}

#[test]
fn due_without_year_rolls_over() {
    // Within 30 days before the meeting: same year (a date just passed).
    assert_eq!(
        resolve_due("1 okt", date(2026, 10, 20), "sv").as_deref(),
        Some("2026-10-01")
    );
    // More than 30 days before: next year.
    assert_eq!(
        resolve_due("5 jan", date(2026, 12, 20), "sv").as_deref(),
        Some("2027-01-05")
    );
    assert_eq!(
        resolve_due("1 sep", date(2026, 10, 20), "sv").as_deref(),
        Some("2027-09-01")
    );
}

#[test]
fn vague_due_is_empty() {
    let tue = date(2026, 10, 20);
    for said in [
        "",
        "nästa vecka",
        "snart",
        "i slutet av månaden",
        "efter mötet",
        "nästa fredag",
        "31 feb",
        "32 okt",
        "4/13",
    ] {
        assert_eq!(resolve_due(said, tue, "sv"), None, "{said:?}");
    }
    // Numeric day/month is ambiguous in English.
    assert_eq!(resolve_due("11/4", tue, "en"), None);
    assert_eq!(resolve_due("4/11", tue, "en"), None);
    for said in ["next week", "soon", "end of the month", "after the meeting"] {
        assert_eq!(resolve_due(said, tue, "en"), None, "{said:?}");
    }
}

#[test]
fn self_commitment_goes_to_speaker() {
    let ctx = ctx();
    let owner = |quote: &str| resolve_owner("speaker", &locate(quote, &ctx).unwrap(), &ctx);
    // Mic → Me.
    assert_eq!(owner("jag tar det"), Owner::Person("p-me".into()));
    // Unnamed system speaker → the speaker, named later.
    assert_eq!(
        owner("någon måste skicka offerten"),
        Owner::Speaker("sp-2".into())
    );
    // Named system speaker → the person.
    assert_eq!(
        owner("vem startar budgetarbetet"),
        Owner::Person("p-karl".into())
    );
    // A segment without speaker, and a notes quote: nobody to commit.
    assert_eq!(owner("tack för idag allihop"), Owner::Unknown);
    assert_eq!(owner("boka lokal till workshop"), Owner::Unknown);
}

#[test]
fn own_speaker_label_counts_as_speaker() {
    let ctx = ctx();
    let quote = locate("någon måste skicka offerten", &ctx).unwrap();
    for label in ["Talare 2", "talare 2", "SPEAKER 2", "Talare 2."] {
        assert_eq!(
            resolve_owner(label, &quote, &ctx),
            Owner::Speaker("sp-2".into()),
            "{label}"
        );
    }
    // A named speaker's label gives the person, as "speaker" does.
    let quote = locate("vem startar budgetarbetet", &ctx).unwrap();
    assert_eq!(
        resolve_owner("Talare 1", &quote, &ctx),
        Owner::Person("p-karl".into())
    );
    // The same certainty gate as "speaker": a quote across two speakers.
    let quote = locate("flyttas till november någon måste", &ctx).unwrap();
    assert_eq!(resolve_owner("Talare 1", &quote, &ctx), Owner::Unknown);
}

#[test]
fn other_speaker_label_is_unknown() {
    let ctx = ctx();
    let quote = locate("någon måste skicka offerten", &ctx).unwrap();
    for label in ["Talare 1", "Talare 3", "Speaker 0", "Talare 0"] {
        assert_eq!(
            resolve_owner(label, &quote, &ctx),
            Owner::Unknown,
            "{label}"
        );
    }
    // A mic quote: the mic has no "Talare" label.
    let quote = locate("jag tar det", &ctx).unwrap();
    assert_eq!(resolve_owner("Talare 0", &quote, &ctx), Owner::Unknown);
    // A notes quote has no speaker at all.
    let quote = locate("boka lokal till workshop", &ctx).unwrap();
    assert_eq!(resolve_owner("Talare 2", &quote, &ctx), Owner::Unknown);
}

/// A hybrid meeting: two room voices on the mic (one named Anna) and a live-transcript
/// mic speaker without person.
fn room_ctx() -> ExtractContext {
    let mut ctx = ctx();
    ctx.segments = vec![
        segment(
            "r1",
            Some("sp-room1"),
            0,
            4_000,
            "Jag kan ta kontakten med leverantören",
        ),
        segment(
            "r2",
            Some("sp-room2"),
            10_000,
            14_000,
            "Jag fixar protokollet till i morgon",
        ),
        segment(
            "r3",
            Some("sp-mic-live"),
            20_000,
            24_000,
            "Jag skickar länken efteråt",
        ),
    ];
    ctx.speakers = vec![
        speaker("sp-room1", Channel::Mic, 1, None),
        speaker("sp-room2", Channel::Mic, 2, Some("p-anna")),
        speaker("sp-mic-live", Channel::Mic, 0, None),
    ];
    ctx
}

#[test]
fn room_voice_commitment_goes_to_the_room_speaker() {
    let ctx = room_ctx();
    let quote = locate("kan ta kontakten med leverantören", &ctx).unwrap();
    for owner in ["speaker", "Rummet 1", "Room 1"] {
        assert_eq!(
            resolve_owner(owner, &quote, &ctx),
            Owner::Speaker("sp-room1".into()),
            "{owner}"
        );
    }
}

#[test]
fn named_room_voice_commitment_goes_to_its_person() {
    let ctx = room_ctx();
    let quote = locate("fixar protokollet till i morgon", &ctx).unwrap();
    assert_eq!(
        resolve_owner("speaker", &quote, &ctx),
        Owner::Person("p-anna".into())
    );
}

#[test]
fn unnamed_live_mic_is_not_me() {
    let ctx = room_ctx();
    let quote = locate("skickar länken efteråt", &ctx).unwrap();
    assert_eq!(
        resolve_owner("speaker", &quote, &ctx),
        Owner::Speaker("sp-mic-live".into())
    );
}

#[test]
fn room_label_of_another_voice_is_unknown() {
    let ctx = room_ctx();
    let quote = locate("kan ta kontakten med leverantören", &ctx).unwrap();
    for owner in ["Rummet 2", "Room 0", "Talare 1"] {
        assert_eq!(
            resolve_owner(owner, &quote, &ctx),
            Owner::Unknown,
            "{owner}"
        );
    }
}

#[test]
fn chunks_name_room_voices() {
    let mut ctx = room_ctx();
    ctx.speakers
        .push(speaker("sp-mic", Channel::Mic, 0, Some("p-me")));
    ctx.segments.push(segment(
        "r4",
        Some("sp-mic"),
        30_000,
        31_000,
        "Tack så mycket",
    ));
    ctx.notes_md.clear();
    let out = chunks(&ctx, 12_000, 3);
    let lines: Vec<&str> = out[0].lines().collect();
    assert_eq!(
        lines,
        [
            "[00:00] Rummet 1: Jag kan ta kontakten med leverantören",
            "[00:10] Anna Berg: Jag fixar protokollet till i morgon",
            "[00:20] Rummet: Jag skickar länken efteråt",
            "[00:30] Elias Wennersten: Tack så mycket",
        ]
    );
}

#[test]
fn named_owner_needs_a_mention_near_the_quote() {
    let ctx = ctx();
    // Me says "jag tar det"; nobody near it mentions Kalle.
    let quote = locate("jag tar det", &ctx).unwrap();
    assert_eq!(resolve_owner("Kalle", &quote, &ctx), Owner::Unknown);
    // Mentioned two segments after an unattributed line (s7 → s9): accepted.
    let mut ctx = self::ctx();
    ctx.segments
        .push(segment("s9", None, 26_500, 27_000, "Kalle, hör du?"));
    let quote = locate("tack för idag allihop", &ctx).unwrap();
    assert_eq!(
        resolve_owner("Kalle", &quote, &ctx),
        Owner::Person("p-karl".into())
    );
    // Three segments away is too far: s5 → s6, s7, s9.
    let quote = locate("jag tar det", &ctx).unwrap();
    assert_eq!(quote.segment_id.as_deref(), Some("s5"));
    assert_eq!(resolve_owner("Kalle", &quote, &ctx), Owner::Unknown);
    // A notes quote looks at its own line only.
    let quote = locate("boka lokal till workshop", &ctx).unwrap();
    assert_eq!(resolve_owner("Kalle", &quote, &ctx), Owner::Unknown);
    ctx.notes_md =
        "# Möte\n- Ring leverantören om priset\n- Boka lokal till workshop (Kalle)".into();
    let quote = locate("boka lokal till workshop", &ctx).unwrap();
    assert_eq!(
        resolve_owner("Kalle", &quote, &ctx),
        Owner::Person("p-karl".into())
    );
}

#[test]
fn addressed_by_name_in_quote_is_accepted() {
    let mut ctx = ctx();
    ctx.people.retain(|p| p.id != "p-anna2"); // one Anna
    ctx.segments.push(segment(
        "s10",
        Some("sp-mic"),
        40_000,
        44_000,
        "Anna, kan du skicka offerten till Region Skåne?",
    ));
    // Me says it (a certain, other speaker), but the quote names Anna.
    let quote = locate("Anna, kan du skicka offerten till Region Skåne?", &ctx).unwrap();
    assert_eq!(quote.speaker_id.as_deref(), Some("sp-mic"));
    assert_eq!(
        resolve_owner("Anna", &quote, &ctx),
        Owner::Person("p-anna".into())
    );
}

#[test]
fn named_owner_other_than_the_certain_speaker_is_unknown() {
    let mut ctx = ctx();
    ctx.segments.push(segment(
        "s9",
        None,
        26_500,
        27_000,
        "Annie och Kalle, hör ni?",
    ));
    // Karl (Talare 1, named) asks; the model names Annie.
    let quote = locate("vem startar budgetarbetet", &ctx).unwrap();
    assert_eq!(resolve_owner("Annie", &quote, &ctx), Owner::Unknown);
    // His own name is fine.
    assert_eq!(
        resolve_owner("Kalle", &quote, &ctx),
        Owner::Person("p-karl".into())
    );
    // An unattributed line has no certain speaker: the mention decides.
    let quote = locate("tack för idag allihop", &ctx).unwrap();
    assert_eq!(
        resolve_owner("Annie", &quote, &ctx),
        Owner::Person("p-anna".into())
    );
}

#[test]
fn named_speaker_keeps_the_speaker_on_the_suggestion() {
    let (_, tasks, _) = postprocess(
        &[chunk(vec![
            task(
                "Starta budgeten",
                "speaker",
                "",
                "",
                "vem startar budgetarbetet",
            ),
            task("Ta det", "speaker", "", "", "någon måste skicka offerten"),
        ])],
        &ctx(),
    );
    let owners: Vec<_> = tasks
        .iter()
        .map(|t| {
            (
                t.assignee_person_id.as_deref(),
                t.assignee_speaker_id.as_deref(),
            )
        })
        .collect();
    assert_eq!(
        owners,
        [(Some("p-karl"), Some("sp-1")), (None, Some("sp-2"))]
    );
}

#[test]
fn named_room_voice_keeps_the_speaker_but_the_me_mic_does_not() {
    let owners = |ctx: &ExtractContext, quote: &str| {
        let (_, tasks, _) = postprocess(
            &[chunk(vec![task("Ta det", "speaker", "", "", quote)])],
            ctx,
        );
        (
            tasks[0].assignee_person_id.clone(),
            tasks[0].assignee_speaker_id.clone(),
        )
    };
    // A named room voice moves with its name, as a named system speaker does.
    assert_eq!(
        owners(&room_ctx(), "fixar protokollet till i morgon"),
        (Some("p-anna".into()), Some("sp-room2".into()))
    );
    // The mic of a remote meeting is Me, with no speaker to rename.
    assert_eq!(owners(&ctx(), "jag tar det"), (Some("p-me".into()), None));
}

#[test]
fn named_owner_matches_alias() {
    let mut ctx = ctx();
    // Everyone is mentioned on a line nobody is certain to have said.
    ctx.segments.push(segment(
        "s10",
        None,
        40_000,
        44_000,
        "Kalle Karl Svensson Annie Anna Lind och Elias Wennersten fixar listan efteråt",
    ));
    let quote = locate("fixar listan efteråt", &ctx).unwrap();
    for (name, want) in [
        ("Kalle", "p-karl"),
        ("kalle", "p-karl"),
        ("Karl", "p-karl"),
        ("karl svensson", "p-karl"),
        ("ANNIE", "p-anna"),
        ("Anna Lind", "p-anna2"),
        // Me can be named too.
        ("Elias", "p-me"),
        ("Elias Wennersten", "p-me"),
    ] {
        assert_eq!(
            resolve_owner(name, &quote, &ctx),
            Owner::Person(want.into()),
            "{name}"
        );
    }
}

#[test]
fn ambiguous_first_name_is_unknown() {
    let ctx = ctx();
    let quote = locate("jag tar det", &ctx).unwrap();
    for name in ["Anna", "Bertil", "", "Svensson"] {
        assert_eq!(
            resolve_owner(name, &quote, &ctx),
            Owner::Unknown,
            "{name:?}"
        );
    }
}

#[test]
fn unknown_board_is_empty() {
    let q = "skicka offerten till kunden";
    let (_, tasks, _) = postprocess(
        &[chunk(vec![
            task("A", "", "", "Marknad", q),
            task("B", "", "", "försäljning", "boka lokal till workshop"),
            task("C", "", "", "Arkiv", "ring leverantören om priset"),
            task("D", "", "", "", "vem startar budgetarbetet"),
        ])],
        &ctx(),
    );
    let boards: Vec<_> = tasks.iter().map(|t| t.board_id.as_deref()).collect();
    assert_eq!(boards, [None, Some("b-sales"), None, None]);
}

#[test]
fn postprocess_fills_suggestion_fields() {
    let (items, tasks, dropped) = postprocess(
        &[ChunkExtraction {
            summary: "Lanseringen flyttas.".into(),
            decisions: vec![RawItem {
                text: " Lanseringen flyttas till november ".into(),
                quote: "vi bestämmer att lanseringen flyttas".into(),
            }],
            questions: vec![
                RawItem {
                    text: "Vem startar budgetarbetet?".into(),
                    quote: "vem startar budgetarbetet egentligen".into(),
                },
                RawItem {
                    text: "  ".into(),
                    quote: "vem startar budgetarbetet egentligen".into(),
                },
            ],
            tasks: vec![
                RawTask {
                    title: " Skicka offerten ".into(),
                    description: "Till kunden.".into(),
                    owner: "speaker".into(),
                    due: "fredag".into(),
                    board: "Försäljning".into(),
                    quote: "jag tar det".into(),
                },
                task("", "", "", "", "boka lokal till workshop"),
            ],
        }],
        &ctx(),
    );
    assert_eq!(items.len(), 2);
    assert_eq!(items[0].kind, ItemKind::Decision);
    assert_eq!(items[0].text, "Lanseringen flyttas till november");
    assert_eq!(items[1].kind, ItemKind::Question);
    assert_eq!(tasks.len(), 1);
    let t = &tasks[0];
    assert_eq!(t.title, "Skicka offerten");
    assert_eq!(t.description_md.as_deref(), Some("Till kunden."));
    assert_eq!(t.assignee_person_id.as_deref(), Some("p-me"));
    assert_eq!(t.assignee_speaker_id, None);
    assert_eq!(t.due_at.as_deref(), Some("2026-10-23"));
    assert_eq!(t.board_id.as_deref(), Some("b-sales"));
    assert_eq!(t.quote.segment_id.as_deref(), Some("s5"));
    assert_eq!(dropped.empty, 2);
    assert_eq!(dropped.quote_not_found, 0);
}

#[test]
fn duplicate_tasks_merge() {
    let (_, tasks, dropped) = postprocess(
        &[
            chunk(vec![task(
                "Skicka offerten",
                "",
                "",
                "",
                "skicka offerten till kunden",
            )]),
            chunk(vec![
                // Same title after normalization: fills the earliest's empty fields.
                task(
                    "skicka offerten!",
                    "speaker",
                    "fredag",
                    "Försäljning",
                    "någon måste skicka offerten till kunden före fredag",
                ),
                // Same title again: the assignee is taken already.
                task(
                    "Skicka offerten.",
                    "Kalle",
                    "",
                    "",
                    "boka lokal till workshop",
                ),
                task(
                    "Ring leverantören",
                    "",
                    "",
                    "",
                    "ring leverantören om priset",
                ),
            ]),
        ],
        &ctx(),
    );
    assert_eq!(dropped.duplicates, 2);
    assert_eq!(tasks.len(), 2, "{tasks:?}");
    let t = &tasks[0];
    // The earliest wins and keeps its own quote; empty fields come from the later.
    assert_eq!(t.title, "Skicka offerten");
    assert_eq!(t.quote.text, "skicka offerten till kunden");
    assert_eq!(t.assignee_speaker_id.as_deref(), Some("sp-2"));
    assert_eq!(t.assignee_person_id, None);
    assert_eq!(t.due_at.as_deref(), Some("2026-10-23"));
    assert_eq!(t.board_id.as_deref(), Some("b-sales"));
    assert_eq!(tasks[1].title, "Ring leverantören");
}

#[test]
fn containment_merge_does_not_borrow_fields() {
    let (_, tasks, dropped) = postprocess(
        &[chunk(vec![
            task("Skicka offerten", "", "", "", "skicka offerten till kunden"),
            // Overlapping quote, other title: merged, but maybe another task, so
            // its owner, due and board are not borrowed.
            task(
                "Mejla offerten till kunden",
                "speaker",
                "fredag",
                "Försäljning",
                "någon måste skicka offerten till kunden före fredag",
            ),
        ])],
        &ctx(),
    );
    assert_eq!(dropped.duplicates, 1);
    assert_eq!(tasks.len(), 1);
    let t = &tasks[0];
    assert_eq!(t.title, "Skicka offerten");
    assert_eq!(
        (&t.assignee_person_id, &t.assignee_speaker_id),
        (&None, &None)
    );
    assert_eq!((&t.due_at, &t.board_id), (&None, &None));
}

#[test]
fn repeated_phrase_by_two_speakers_gives_unknown_owner() {
    let mut ctx = ctx();
    // Karl says it first, Me later (s5, s8): whose commitment is a guess.
    ctx.segments
        .push(segment("s10", Some("sp-1"), 1_000, 2_000, "Jag tar det."));
    let quote = locate("jag tar det", &ctx).unwrap();
    assert_eq!(quote.segment_id.as_deref(), Some("s10"));
    assert_eq!(resolve_owner("speaker", &quote, &ctx), Owner::Unknown);
    // Said again later by someone else counts the same.
    let mut ctx = self::ctx();
    ctx.segments
        .push(segment("s10", Some("sp-1"), 40_000, 42_000, "Jag tar det."));
    let quote = locate("jag tar det", &ctx).unwrap();
    assert_eq!(quote.segment_id.as_deref(), Some("s5"));
    assert_eq!(resolve_owner("speaker", &quote, &ctx), Owner::Unknown);
}

#[test]
fn quote_spanning_two_speakers_gives_unknown_owner() {
    let ctx = ctx();
    // s2 (Karl) + s3 (Talare 2).
    let quote = locate("flyttas till november någon måste", &ctx).unwrap();
    assert_eq!(quote.speaker_id.as_deref(), Some("sp-1"));
    assert_eq!(resolve_owner("speaker", &quote, &ctx), Owner::Unknown);
    // Within one speaker's two segments it is that speaker.
    let quote = locate("skicka offerten till kunden", &ctx).unwrap();
    assert_eq!(
        resolve_owner("speaker", &quote, &ctx),
        Owner::Speaker("sp-2".into())
    );
}

#[test]
fn stopword_only_quote_is_rejected() {
    let mut ctx = ctx();
    ctx.segments.push(segment(
        "s10",
        Some("sp-1"),
        40_000,
        42_000,
        "Och det är så, okej.",
    ));
    for (quote, found) in [
        ("och det är", false),
        ("Och det är så", false),
        ("det är så okej", false),
        ("jag tar det", true),
    ] {
        assert_eq!(locate(quote, &ctx).is_some(), found, "{quote:?}");
    }
}

#[test]
fn chunks_name_speakers_and_append_notes() {
    let mut ctx = ctx();
    ctx.segments.push(segment(
        "s9",
        Some("sp-2"),
        3_725_000,
        3_730_000,
        "Sista ordet.",
    ));
    let out = chunks(&ctx, 12_000, 3);
    assert_eq!(out.len(), 1);
    let lines: Vec<&str> = out[0].lines().collect();
    assert_eq!(lines[0], "[00:00] Elias Wennersten: Okej, då kör vi igång.");
    assert_eq!(
        lines[1],
        "[00:04] Karl Svensson: Vi bestämmer att lanseringen flyttas till november."
    );
    assert_eq!(lines[2], "[00:09] Talare 2: Någon måste skicka offerten");
    assert_eq!(lines[6], "[00:26] Okänd: Tack för idag allihop");
    assert_eq!(lines[8], "[1:02:05] Talare 2: Sista ordet.");
    assert_eq!(lines[9], "Anteckningar:");
    assert_eq!(lines[10], "# Möte");
    assert_eq!(lines.len(), 13);

    ctx.notes_md = "  \n".into();
    assert!(!chunks(&ctx, 12_000, 3)[0].contains("Anteckningar:"));
}

#[test]
fn chunks_overlap_and_fit() {
    let mut ctx = ctx();
    ctx.segments = (0..400)
        .map(|i| {
            segment(
                &format!("s{i}"),
                Some(if i % 2 == 0 { "sp-mic" } else { "sp-1" }),
                i * 5_000,
                i * 5_000 + 4_000,
                &format!(
                    "Rad nummer {i} med lite text så att raden blir ungefär åttio tecken lång."
                ),
            )
        })
        .collect();
    let out = chunks(&ctx, 12_000, 3);
    assert!(out.len() > 2, "{}", out.len());
    for c in &out {
        assert!(c.chars().count() <= 12_000, "{}", c.chars().count());
    }
    for pair in out.windows(2) {
        let a: Vec<&str> = pair[0].lines().collect();
        let b: Vec<&str> = pair[1].lines().collect();
        assert_eq!(a[a.len() - 3..], b[..3]);
    }
    // Every segment is in some chunk, in order; notes close the last chunk.
    let all = out.join("\n");
    assert!(all.contains("Rad nummer 0 "));
    assert!(all.contains("Rad nummer 399 "));
    assert!(out.last().unwrap().ends_with("- Boka lokal till workshop"));
    assert_eq!(all.matches("Anteckningar:").count(), 1);
}
