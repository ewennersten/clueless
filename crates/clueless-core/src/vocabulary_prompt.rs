//! The word list and People names as Whisper's `initial_prompt` (pure).
//!
//! Whisper reads at most ~224 tokens of prompt and hallucinates when it is long, so the
//! text is capped; what does not fit is reported so Settings can say so.

use std::collections::HashSet;

/// Longest prompt text, lead included.
pub const MAX_PROMPT_CHARS: usize = 400;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VocabularyPrompt {
    /// `None` when there is nothing to say.
    pub text: Option<String>,
    /// Entries that did not fit, in input order.
    pub left_out: Vec<String>,
}

/// Word-list entries first, then People names, so names are trimmed before the words
/// the user chose. Entries are deduplicated case-insensitively; once one does not fit,
/// it and everything after it is left out.
pub fn vocabulary_prompt(words: &[String], names: &[String], language: &str) -> VocabularyPrompt {
    let lead = if language == "sv" {
        "Ord och namn: "
    } else {
        "Words and names: "
    };
    let mut seen = HashSet::new();
    let mut text = String::new();
    let mut length = lead.chars().count();
    let mut left_out = Vec::new();
    for entry in words.iter().chain(names) {
        // Whisper's binding panics on NUL.
        let entry = entry.replace('\0', "");
        let entry = entry.trim();
        if entry.is_empty() || !seen.insert(entry.to_lowercase()) {
            continue;
        }
        let added = entry.chars().count() + if text.is_empty() { 0 } else { 2 };
        if left_out.is_empty() && length + added <= MAX_PROMPT_CHARS {
            if !text.is_empty() {
                text.push_str(", ");
            }
            text.push_str(entry);
            length += added;
        } else {
            left_out.push(entry.to_string());
        }
    }
    VocabularyPrompt {
        text: (!text.is_empty()).then(|| format!("{lead}{text}")),
        left_out,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn prompt_caps_and_dedupes() {
        let p = vocabulary_prompt(
            &list(&["Anna", "Clueless", "anna"]),
            &list(&["Anna", "Björn"]),
            "sv",
        );
        assert_eq!(
            p.text.as_deref(),
            Some("Ord och namn: Anna, Clueless, Björn")
        );
        assert!(p.left_out.is_empty());

        let words: Vec<String> = (0..200).map(|i| format!("Ordnummer{i:03}")).collect();
        let p = vocabulary_prompt(&words[..100], &words[100..], "sv");
        assert!(p.text.as_ref().unwrap().chars().count() <= MAX_PROMPT_CHARS);
        assert!(!p.left_out.is_empty());
        let kept = 200 - p.left_out.len();
        assert_eq!(
            p.left_out,
            words[kept..],
            "trimmed from the end, in input order"
        );
        assert!(kept < 100, "names were trimmed before word-list entries");
    }

    #[test]
    fn no_entries_no_prompt() {
        let p = vocabulary_prompt(&list(&["  ", ""]), &[], "sv");
        assert_eq!(
            p,
            VocabularyPrompt {
                text: None,
                left_out: vec![]
            }
        );
    }

    #[test]
    fn english_lead() {
        let p = vocabulary_prompt(&list(&["Anna"]), &[], "en");
        assert_eq!(p.text.as_deref(), Some("Words and names: Anna"));
    }
}
