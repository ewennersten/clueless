use chrono::{Datelike, Days, NaiveDate};

const SV_MONTHS: [&str; 12] = [
    "januari",
    "februari",
    "mars",
    "april",
    "maj",
    "juni",
    "juli",
    "augusti",
    "september",
    "oktober",
    "november",
    "december",
];
const EN_MONTHS: [&str; 12] = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
];
const SV_WEEKDAYS: [&str; 7] = [
    "måndag", "tisdag", "onsdag", "torsdag", "fredag", "lördag", "söndag",
];
const EN_WEEKDAYS: [&str; 7] = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
];
/// Leading words that do not change the date ("på fredag", "den 4 november").
const SV_FILLER: [&str; 4] = ["den", "på", "senast", "till"];
const EN_FILLER: [&str; 4] = ["on", "by", "the", "until"];
/// A date without year this far before the meeting means next year.
const PAST_DAYS: u64 = 30;

/// Turns a due date as said into `YYYY-MM-DD`, relative to the meeting date: ISO
/// dates, day + month ("4 nov", "den 4 november", Swedish "4/11"), weekdays (the next
/// one after the meeting day; the same weekday is a week later) and today, tomorrow,
/// the day after. Weekdays, relative days and leading fillers are understood in
/// Swedish and English whatever the meeting's language (a model may answer in the
/// other one; the words never collide); month names and numeric day/month follow
/// `language` ("sv" or else English). Anything vaguer ("nästa vecka", "snart") is
/// `None`: an empty due beats a wrong one.
pub fn resolve_due(said: &str, meeting_date: NaiveDate, language: &str) -> Option<String> {
    let sv = language == "sv";
    let lower = said.trim().to_lowercase();
    let mut words: Vec<&str> = lower
        .split_whitespace()
        .map(|w| w.trim_end_matches(['.', ',', '!']))
        .collect();
    while words
        .first()
        .is_some_and(|w| SV_FILLER.contains(w) || EN_FILLER.contains(w))
    {
        words.remove(0);
    }
    resolve(&words, meeting_date, sv).map(|d| d.to_string())
}

fn resolve(words: &[&str], meeting: NaiveDate, sv: bool) -> Option<NaiveDate> {
    let days_ahead = match words {
        ["idag"] | ["i", "dag"] | ["today"] => Some(0),
        ["imorgon"] | ["i", "morgon"] | ["tomorrow"] => Some(1),
        ["övermorgon"] | ["i", "övermorgon"] | ["day", "after", "tomorrow"] => Some(2),
        _ => None,
    };
    if let Some(n) = days_ahead {
        return meeting.checked_add_days(Days::new(n));
    }
    let month = |w: &str| month(w, sv);
    match *words {
        [w] => iso(w)
            .or_else(|| weekday(w, meeting))
            // Day/month only in Swedish: "11/4" is ambiguous in English.
            .or_else(|| sv.then(|| day_slash_month(w, meeting)).flatten()),
        [d, m] => match (number(d), month(m)) {
            (Some(d), Some(m)) => without_year(d, m, meeting),
            _ if !sv => without_year(number(m)?, month(d)?, meeting),
            _ => None,
        },
        [d, m, y] => match (number(d), month(m)) {
            (Some(d), Some(m)) => NaiveDate::from_ymd_opt(year(y)?, m, d),
            _ if !sv => NaiveDate::from_ymd_opt(year(y)?, month(d)?, number(m)?),
            _ => None,
        },
        _ => None,
    }
}

fn number(w: &str) -> Option<u32> {
    (!w.is_empty() && w.len() <= 2 && w.bytes().all(|b| b.is_ascii_digit()))
        .then(|| w.parse().ok())
        .flatten()
}

fn year(w: &str) -> Option<i32> {
    (w.len() == 4 && w.bytes().all(|b| b.is_ascii_digit()))
        .then(|| w.parse().ok())
        .flatten()
}

/// Full month name or its first three letters ("nov", "maj").
fn month(w: &str, sv: bool) -> Option<u32> {
    let names = if sv { &SV_MONTHS } else { &EN_MONTHS };
    let i = names
        .iter()
        .position(|n| *n == w || (w.chars().count() == 3 && n.starts_with(w)))?;
    Some(i as u32 + 1)
}

fn iso(w: &str) -> Option<NaiveDate> {
    let parts: Vec<&str> = w.split('-').collect();
    match parts[..] {
        [y, m, d] if m.len() == 2 && d.len() == 2 => {
            NaiveDate::from_ymd_opt(year(y)?, number(m)?, number(d)?)
        }
        _ => None,
    }
}

fn day_slash_month(w: &str, meeting: NaiveDate) -> Option<NaiveDate> {
    let (d, m) = w.split_once('/')?;
    without_year(number(d)?, number(m)?, meeting)
}

fn weekday(w: &str, meeting: NaiveDate) -> Option<NaiveDate> {
    let target = (SV_WEEKDAYS.iter().position(|n| *n == w))
        .or_else(|| EN_WEEKDAYS.iter().position(|n| *n == w))? as u64;
    let today = u64::from(meeting.weekday().num_days_from_monday());
    let ahead = (target + 7 - today) % 7;
    meeting.checked_add_days(Days::new(if ahead == 0 { 7 } else { ahead }))
}

fn without_year(day: u32, month: u32, meeting: NaiveDate) -> Option<NaiveDate> {
    let date = NaiveDate::from_ymd_opt(meeting.year(), month, day)?;
    if date < meeting.checked_sub_days(Days::new(PAST_DAYS))? {
        NaiveDate::from_ymd_opt(meeting.year() + 1, month, day)
    } else {
        Some(date)
    }
}
