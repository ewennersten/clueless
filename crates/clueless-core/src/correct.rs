//! Word matching for transcript corrections (pure, no database). A word is a run of
//! Unicode letters and digits; punctuation and spaces separate words.

use crate::model::WordChange;

fn is_word(c: char) -> bool {
    c.is_alphanumeric()
}

/// Byte spans of the words in `text`.
fn words(text: &str) -> Vec<(usize, usize)> {
    let mut spans = Vec::new();
    let mut start = None;
    for (i, c) in text.char_indices() {
        match (is_word(c), start) {
            (true, None) => start = Some(i),
            (false, Some(s)) => {
                spans.push((s, i));
                start = None;
            }
            _ => {}
        }
    }
    if let Some(s) = start {
        spans.push((s, text.len()));
    }
    spans
}

/// The single contiguous run of words that differs between `old` and `new`, as typed
/// in each. `None` when no word changed, when words were only added or removed, or
/// when more than one run changed.
pub fn word_change(old: &str, new: &str) -> Option<WordChange> {
    let (a, b) = (words(old), words(new));
    let wa: Vec<&str> = a.iter().map(|&(s, e)| &old[s..e]).collect();
    let wb: Vec<&str> = b.iter().map(|&(s, e)| &new[s..e]).collect();
    let prefix = wa.iter().zip(&wb).take_while(|(x, y)| x == y).count();
    let suffix = wa
        .iter()
        .rev()
        .zip(wb.iter().rev())
        .take(wa.len().min(wb.len()) - prefix)
        .take_while(|(x, y)| x == y)
        .count();
    let (end_a, end_b) = (wa.len() - suffix, wb.len() - suffix);
    let (ma, mb) = (&wa[prefix..end_a], &wb[prefix..end_b]);
    // A word on both sides of the run is an unchanged word between two changes.
    if ma.is_empty() || mb.is_empty() || ma.iter().any(|w| mb.contains(w)) {
        return None;
    }
    Some(WordChange {
        from: old[a[prefix].0..a[end_a - 1].1].to_string(),
        to: new[b[prefix].0..b[end_b - 1].1].to_string(),
    })
}

/// Byte ranges of the whole-word, case-insensitive occurrences of `from` in `text`.
fn matches(text: &str, from: &str) -> Vec<(usize, usize)> {
    let mut found: Vec<(usize, usize)> = Vec::new();
    let mut prev: Option<char> = None;
    for (i, c) in text.char_indices() {
        let boundary = !prev.is_some_and(is_word);
        prev = Some(c);
        if !boundary || found.last().is_some_and(|&(_, e)| i < e) {
            continue;
        }
        let mut rest = text[i..].chars();
        let mut end = i;
        let same = from.chars().all(|f| match rest.next() {
            Some(t) if t.to_lowercase().eq(f.to_lowercase()) => {
                end += t.len_utf8();
                true
            }
            _ => false,
        });
        if same && end > i && !text[end..].chars().next().is_some_and(is_word) {
            found.push((i, end));
        }
    }
    found
}

/// Whole-word, case-insensitive occurrences of `from` in `text`.
pub fn count_word(text: &str, from: &str) -> usize {
    matches(text, from).len()
}

/// The occurrences [`replace_word`] would actually change (a case-only fix leaves the
/// ones that are already right).
pub fn count_changes(text: &str, from: &str, to: &str) -> usize {
    matches(text, from)
        .into_iter()
        .filter(|&(s, e)| replacement(&text[s..e], from, to) != text[s..e])
        .count()
}

/// `to` for one occurrence. A `to` with an upper-case letter after its first ("SAP",
/// "iPhone") is always as typed. Otherwise its first letter takes the occurrence's case
/// ("Exporten" → "Exportjobbet", "exporten" → "exportjobbet"), unless the edit itself
/// raised it (`from` lower-case, `to` upper-case, as "ana" → "Anna"); then as typed.
fn replacement(occurrence: &str, from: &str, to: &str) -> String {
    let mut chars = to.chars();
    let raised = from.starts_with(char::is_lowercase) && to.starts_with(char::is_uppercase);
    if to.chars().skip(1).any(char::is_uppercase) {
        return to.to_string();
    }
    match chars.next() {
        Some(first) if occurrence.starts_with(char::is_uppercase) => {
            first.to_uppercase().chain(chars).collect()
        }
        Some(first) if occurrence.starts_with(char::is_lowercase) && !raised => {
            first.to_lowercase().chain(chars).collect()
        }
        _ => to.to_string(),
    }
}

fn rewrite(text: &str, from: &str, with: impl Fn(&str) -> String) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for (s, e) in matches(text, from) {
        out.push_str(&text[last..s]);
        out.push_str(&with(&text[s..e]));
        last = e;
    }
    out.push_str(&text[last..]);
    out
}

/// Replace every whole-word, case-insensitive occurrence of `from` with `to`, see
/// [`replacement`].
pub fn replace_word(text: &str, from: &str, to: &str) -> String {
    rewrite(text, from, |o| replacement(o, from, to))
}

/// Replace the whole-word occurrences spelled exactly `from` with `to` as typed: one
/// line's edit, mirrored in a quote of that line.
pub fn replace_exact(text: &str, from: &str, to: &str) -> String {
    rewrite(text, from, |o| if o == from { to } else { o }.to_string())
}
