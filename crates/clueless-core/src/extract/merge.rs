use super::normalize;
use crate::model::{NewItem, NewSuggestion, Quote};

/// One normalized quote contains the other (on word boundaries).
fn overlaps(a: &Quote, b: &Quote) -> bool {
    let (a, b) = (
        format!(" {} ", normalize(&a.text)),
        format!(" {} ", normalize(&b.text)),
    );
    a.contains(&b) || b.contains(&a)
}

/// Drops a decision or question that repeats an earlier one of the same kind: same
/// normalized text, or overlapping quotes. The earliest is kept.
pub fn dedupe_items(items: Vec<NewItem>) -> Vec<NewItem> {
    let mut kept: Vec<NewItem> = Vec::new();
    for item in items {
        let text = normalize(&item.text);
        let seen = kept.iter().any(|k| {
            k.kind == item.kind && (normalize(&k.text) == text || overlaps(&k.quote, &item.quote))
        });
        if !seen {
            kept.push(item);
        }
    }
    kept
}

/// Merges suggestions with the same normalized title or overlapping quotes into the
/// earliest. Only a same-title duplicate fills the earliest's empty fields
/// (description, assignee, due, board): a different title over an overlapping quote
/// may be another task, and its fields would be borrowed.
pub fn dedupe_tasks(tasks: Vec<NewSuggestion>) -> Vec<NewSuggestion> {
    let mut kept: Vec<NewSuggestion> = Vec::new();
    for task in tasks {
        let title = normalize(&task.title);
        match kept
            .iter_mut()
            .find(|k| normalize(&k.title) == title || overlaps(&k.quote, &task.quote))
        {
            Some(k) if normalize(&k.title) != title => {}
            Some(k) => {
                k.description_md = k.description_md.take().or(task.description_md);
                // The assignee is one field: a person or a speaker, never both.
                if k.assignee_person_id.is_none() && k.assignee_speaker_id.is_none() {
                    k.assignee_person_id = task.assignee_person_id;
                    k.assignee_speaker_id = task.assignee_speaker_id;
                }
                k.due_at = k.due_at.take().or(task.due_at);
                k.board_id = k.board_id.take().or(task.board_id);
            }
            None => kept.push(task),
        }
    }
    kept
}
