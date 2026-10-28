use clueless_core::extract::{drop_echo, normalize};
use clueless_core::model::{Channel, FineSegment};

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
