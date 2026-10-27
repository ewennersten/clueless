/// Lowercase, every non-alphanumeric character a space, whitespace collapsed and
/// trimmed. Keeps å/ä/ö. Used to compare quotes and transcript text.
pub fn normalize(text: &str) -> String {
    let spaced: String = text
        .chars()
        .flat_map(char::to_lowercase)
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect();
    spaced.split_whitespace().collect::<Vec<_>>().join(" ")
}
