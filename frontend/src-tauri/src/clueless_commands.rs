//! Tauri commands for the Clueless data model.
//!
//! Each command is a thin wrapper over the method of the same name on
//! [`clueless_core::Store`], which owns the transaction. Arguments arrive from the
//! frontend in camelCase (Tauri maps them to these snake_case names); the typed
//! frontend client is `frontend/src/lib/api/clueless.ts`.

use std::collections::BTreeMap;

use clueless_core::model::*;
use clueless_core::order::Placement;
use clueless_core::{CommandError, Store};
use serde_json::Value;
use tauri::State;

use crate::state::AppState;

fn store(state: &AppState) -> Store {
    Store::new(state.db_manager.pool().clone())
}

macro_rules! commands {
    ($( $name:ident ( $( $arg:ident : $ty:ty ),* ) -> $ret:ty ; )*) => {
        $(
            #[tauri::command]
            pub async fn $name(state: State<'_, AppState> $(, $arg: $ty)*) -> Result<$ret, CommandError> {
                store(&state).$name($($arg),*).await.map_err(|e| {
                    log::warn!(concat!(stringify!($name), " failed: {}"), e);
                    CommandError::from(e)
                })
            }
        )*

        /// Every command in this module, for the drift test below.
        #[cfg(test)]
        pub const COMMAND_NAMES: &[&str] = &[$(stringify!($name)),*];
    };
}

commands! {
    // boards
    boards_list(include_archived: bool) -> Vec<Board>;
    board_create(input: CreateBoardInput) -> Board;
    board_update(id: String, input: UpdateBoardInput) -> Board;
    board_reorder(id: String, placement: Placement) -> Board;
    board_set_archived(id: String, archived: bool) -> Board;
    board_view(id: String) -> BoardView;
    board_list_settings_set(id: String, settings: ListSettings) -> ListSettings;
    board_card_field_set(board_id: String, field: CardField, show: bool) -> CardFields;
    // columns
    column_create(input: CreateColumnInput) -> Column;
    column_update(id: String, input: UpdateColumnInput) -> Column;
    column_reorder(id: String, placement: Placement) -> Column;
    column_delete(id: String, move_cards_to: Option<String>) -> ();
    // tasks
    tasks_list(filter: TaskFilter) -> Vec<TaskSummary>;
    task_get(id: String) -> TaskDetail;
    task_create(input: CreateTaskInput) -> TaskDetail;
    task_update(id: String, input: UpdateTaskInput) -> Task;
    tasks_trash(ids: Vec<String>) -> Vec<Task>;
    tasks_restore(ids: Vec<String>) -> Vec<Task>;
    tasks_delete_forever(ids: Vec<String>) -> ();
    trash_list() -> Vec<TaskSummary>;
    trash_empty() -> ();
    task_set_completed(id: String, completed: bool) -> Task;
    task_add_to_board(task_id: String, input: BoardPlacement) -> Membership;
    task_remove_from_board(task_id: String, board_id: String) -> ();
    task_card_field_set(task_id: String, field: String, show: Option<bool>) -> BTreeMap<String, bool>;
    task_move(task_id: String, board_id: String, column_id: String, placement: Placement) -> Membership;
    // properties
    properties_list(include_archived: bool) -> Vec<PropertyDef>;
    property_create(input: CreatePropertyInput) -> PropertyDef;
    property_update(id: String, input: UpdatePropertyInput) -> PropertyDef;
    property_reorder(id: String, placement: Placement) -> PropertyDef;
    property_set_archived(id: String, archived: bool) -> PropertyDef;
    property_value_count(id: String) -> u32;
    property_delete(id: String) -> ();
    option_create(property_id: String, input: NewOptionSpec, placement: Placement) -> PropertyOption;
    option_update(id: String, input: UpdateOptionInput) -> PropertyOption;
    option_reorder(id: String, placement: Placement) -> PropertyOption;
    option_delete(id: String) -> ();
    board_property_set(input: SetBoardPropertyInput) -> BoardProperty;
    board_property_remove(board_id: String, property_id: String) -> ();
    board_property_reorder(board_id: String, property_id: String, placement: Placement) -> BoardProperty;
    property_value_set(task_id: String, property_id: String, value: Value) -> Option<PropertyValue>;
    // checklist
    checklist_add(task_id: String, parent_id: Option<String>, text: String, placement: Placement) -> ChecklistItem;
    checklist_update_text(id: String, text: String) -> ChecklistItem;
    checklist_toggle(id: String, done: bool) -> Vec<ChecklistItem>;
    checklist_move(id: String, parent_id: Option<String>, placement: Placement) -> ChecklistItem;
    checklist_delete(id: String) -> ();
    // comments
    comment_add(task_id: String, body_md: String) -> Comment;
    comment_update(id: String, body_md: String) -> Comment;
    comment_delete(id: String) -> ();
    // people
    people_list() -> Vec<Person>;
    person_get_me() -> Person;
    person_create(input: PersonInput) -> Person;
    person_update(id: String, input: PersonInput) -> Person;
    person_delete(id: String) -> ();
    // meetings
    meetings_list() -> Vec<MeetingSummary>;
    meeting_get(id: String) -> MeetingDetail;
    meeting_update(id: String, input: UpdateMeetingInput) -> Meeting;
    speaker_assign(id: String, person_id: Option<String>) -> MeetingSpeaker;
    // meeting_delete lives in meetings::commands (it emits meeting-changed for the tray)
    meetings_search(query: String, limit: Option<i64>) -> Vec<MeetingHit>;
    // transcript corrections and the word list
    segment_correct(segment_id: String, text: String) -> SegmentCorrection;
    transcript_apply_word(meeting_id: String, change: WordChange, add_to_vocabulary: bool) -> Correction;
    transcript_correction_undo(undo: CorrectionUndo) -> Vec<Segment>;
    vocabulary_list() -> VocabularyState;
    vocabulary_add(text: String) -> VocabularyEntry;
    vocabulary_delete(id: String) -> ();
    // suggestions
    suggestions_list(meeting_id: Option<String>) -> Vec<Suggestion>;
    suggestion_update(id: String, input: UpdateSuggestionInput) -> Suggestion;
    // accept, dismiss and accept all live in meetings::commands (they refresh the tray)
    inbox_count() -> i64;
    // activity and search
    activity_for_task(task_id: String, limit: Option<i64>) -> Vec<ActivityEntry>;
    search_tasks(query: String, limit: Option<i64>) -> Vec<SearchHit>;
}

#[cfg(test)]
mod tests {
    use super::COMMAND_NAMES;

    /// Every command must be registered in lib.rs and exposed by the typed frontend
    /// client and the browser mock, so the three lists never drift apart.
    #[test]
    fn commands_are_registered_and_exposed() {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
        let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
        let client = std::fs::read_to_string(format!("{root}/src/lib/api/clueless.ts")).unwrap();
        let mock = std::fs::read_to_string(format!("{root}/src/mocks/clueless-mock.ts")).unwrap();
        let modules = [("clueless_commands", COMMAND_NAMES), ("meetings::commands", crate::meetings::commands::COMMAND_NAMES)];
        for (module, names) in modules {
            for name in names {
                assert!(lib.contains(&format!("{module}::{name},")), "{name} not registered in lib.rs");
                assert!(client.contains(&format!("'{name}'")), "{name} missing from src/lib/api/clueless.ts");
                assert!(mock.contains(&format!("{name}:")) || mock.contains(&format!("{name}(")), "{name} missing from the browser mock");
            }
        }
    }
}
