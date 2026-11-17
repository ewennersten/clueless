//! Domain types shared with the frontend. Everything here is exported to TypeScript
//! (`frontend/src/bindings/`) with ts-rs and serialized as camelCase.

use std::collections::BTreeMap;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use ts_rs::TS;

use crate::order::Placement;

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Board {
    pub id: String,
    pub name: String,
    pub color_key: String,
    pub position: String,
    pub archived_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Column {
    pub id: String,
    pub board_id: String,
    pub name: String,
    pub color_key: Option<String>,
    pub position: String,
    pub marks_complete: bool,
    #[ts(type = "number | null")]
    pub wip_limit: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub description_md: String,
    pub assignee_person_id: Option<String>,
    pub due_at: Option<String>,
    pub due_has_time: bool,
    pub completed_at: Option<String>,
    pub source_meeting_id: Option<String>,
    pub source_quote: Option<String>,
    #[ts(type = "number | null")]
    pub source_start_ms: Option<i64>,
    #[ts(type = "number | null")]
    pub source_end_ms: Option<i64>,
    /// Set while the task is in the trash.
    pub deleted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// A task's place on one board.
#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Membership {
    pub board_id: String,
    pub task_id: String,
    pub column_id: String,
    pub position: String,
    pub added_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum PropertyType {
    Select,
    MultiSelect,
    Checkbox,
    Slider,
    Number,
    Text,
    Date,
    Person,
    Url,
}

impl PropertyType {
    pub fn as_str(self) -> &'static str {
        match self {
            PropertyType::Select => "select",
            PropertyType::MultiSelect => "multi_select",
            PropertyType::Checkbox => "checkbox",
            PropertyType::Slider => "slider",
            PropertyType::Number => "number",
            PropertyType::Text => "text",
            PropertyType::Date => "date",
            PropertyType::Person => "person",
            PropertyType::Url => "url",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "select" => PropertyType::Select,
            "multi_select" => PropertyType::MultiSelect,
            "checkbox" => PropertyType::Checkbox,
            "slider" => PropertyType::Slider,
            "number" => PropertyType::Number,
            "text" => PropertyType::Text,
            "date" => PropertyType::Date,
            "person" => PropertyType::Person,
            "url" => PropertyType::Url,
            _ => return None,
        })
    }

    pub fn has_options(self) -> bool {
        matches!(self, PropertyType::Select | PropertyType::MultiSelect)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PropertyOption {
    pub id: String,
    pub property_id: String,
    pub label: String,
    pub color_key: String,
    pub position: String,
}

/// A property in the global library, with its options (for select / tags).
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PropertyDef {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: PropertyType,
    /// Type-specific settings, e.g. `{ "min": 0, "max": 10, "step": 1, "unit": "h" }`.
    pub config: Value,
    /// Value given to tasks created on a board that shows the property, in the same
    /// shape as a task value. `null` means no default.
    pub default_value: Option<Value>,
    pub position: String,
    pub archived_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub options: Vec<PropertyOption>,
}

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BoardProperty {
    pub board_id: String,
    pub property_id: String,
    pub position: String,
    pub show_on_card: bool,
    pub show_in_list: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PropertyValue {
    pub task_id: String,
    pub property_id: String,
    pub value: Value,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ChecklistItem {
    pub id: String,
    pub task_id: String,
    pub parent_id: Option<String>,
    pub text: String,
    pub done: bool,
    pub position: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Comment {
    pub id: String,
    pub task_id: String,
    pub body_md: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Person {
    pub id: String,
    pub display_name: String,
    pub organization: Option<String>,
    pub email: Option<String>,
    pub aliases: Vec<String>,
    pub notes: Option<String>,
    pub is_me: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ActivityEntry {
    pub id: String,
    pub task_id: Option<String>,
    pub entity_type: String,
    pub entity_id: String,
    pub action: String,
    pub payload: Value,
    pub created_at: String,
}

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

/// A task as shown in lists and on cards: the global fields plus the boards it is on
/// and all its property values.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TaskSummary {
    pub task: Task,
    pub memberships: Vec<Membership>,
    /// Property id → value.
    pub values: BTreeMap<String, Value>,
    #[ts(type = "number")]
    pub checklist_total: i64,
    #[ts(type = "number")]
    pub checklist_done: i64,
    /// The checklist, parents before children, each level by position (for cards
    /// that show it).
    pub checklist: Vec<ChecklistItem>,
    /// Fields this task shows or hides on its cards on every board, overriding the
    /// boards: `assignee`, `due`, `description`, `checklist` or `property:<id>`.
    pub card_fields: BTreeMap<String, bool>,
}

/// Everything about one task, for the task drawer.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TaskDetail {
    pub task: Task,
    pub memberships: Vec<Membership>,
    pub values: Vec<PropertyValue>,
    pub checklist: Vec<ChecklistItem>,
    pub comments: Vec<Comment>,
    /// See `TaskSummary::card_fields`.
    pub card_fields: BTreeMap<String, bool>,
}

/// One board ready to render as Kanban or list.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BoardView {
    pub board: Board,
    pub columns: Vec<Column>,
    /// The board's chosen properties, in display order, with their definitions.
    pub properties: Vec<BoardPropertyView>,
    /// Cards sorted by column position, then card position.
    pub cards: Vec<TaskSummary>,
    /// How this board's list view is sorted, filtered and grouped.
    pub list_settings: ListSettings,
    /// Which built-in fields this board's cards show.
    pub card_fields: CardFields,
}

/// A card's built-in fields (its properties are fields too, as `property:<id>`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CardField {
    Assignee,
    Due,
    Description,
    Checklist,
}

impl CardField {
    pub const ALL: [CardField; 4] = [
        CardField::Assignee,
        CardField::Due,
        CardField::Description,
        CardField::Checklist,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            CardField::Assignee => "assignee",
            CardField::Due => "due",
            CardField::Description => "description",
            CardField::Checklist => "checklist",
        }
    }
}

/// Which built-in fields a board's cards show; its properties use `show_on_card`.
/// A task can override any field (see `TaskSummary::card_fields`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct CardFields {
    pub assignee: bool,
    pub due: bool,
    pub description: bool,
    pub checklist: bool,
}

impl Default for CardFields {
    fn default() -> Self {
        Self {
            assignee: true,
            due: true,
            description: false,
            checklist: true,
        }
    }
}

impl CardFields {
    pub fn set(&mut self, field: CardField, show: bool) {
        match field {
            CardField::Assignee => self.assignee = show,
            CardField::Due => self.due = show,
            CardField::Description => self.description = show,
            CardField::Checklist => self.checklist = show,
        }
    }
}

/// The saved list view of a board. Fields are `title`, `column`, `due`, `assignee`,
/// `completed`, `boards` or `property:<id>`; the frontend applies the settings to
/// the board's cards.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ListSettings {
    /// Applied in order: the first key wins, later keys break ties.
    #[serde(default)]
    pub sort: Vec<ListSort>,
    /// All filters must match.
    #[serde(default)]
    pub filters: Vec<ListFilter>,
    /// `column`, `assignee`, `completed` or a select, person or checkbox property.
    #[serde(default)]
    pub group_by: Option<String>,
    /// Fields hidden as list columns.
    #[serde(default)]
    pub hidden: Vec<String>,
}

impl Default for ListSettings {
    fn default() -> Self {
        Self {
            sort: Vec::new(),
            filters: Vec::new(),
            group_by: Some("column".into()),
            hidden: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ListSort {
    pub field: String,
    #[serde(default)]
    pub descending: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ListFilter {
    pub field: String,
    pub op: FilterOp,
    /// An option id or ids for `is` / `isNot` on options, text for `contains`, an ISO
    /// date for `before` / `after`, a person id, or a boolean.
    #[serde(default)]
    pub value: Option<Value>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum FilterOp {
    Is,
    IsNot,
    Contains,
    IsEmpty,
    IsNotEmpty,
    Before,
    After,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BoardPropertyView {
    pub board_property: BoardProperty,
    pub property: PropertyDef,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SearchHit {
    pub task_id: String,
    pub title: String,
    /// Matched text with `[` `]` around hits, for highlighting.
    pub snippet: String,
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/// Deserialize a field that distinguishes "absent" (`None`) from "set to null"
/// (`Some(None)`), for patch inputs.
pub(crate) fn double_option<'de, D, T>(de: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(de).map(Some)
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewColumnSpec {
    pub name: String,
    #[serde(default)]
    #[ts(optional)]
    pub color_key: Option<String>,
    #[serde(default)]
    pub marks_complete: bool,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreateBoardInput {
    pub name: String,
    pub color_key: String,
    /// Columns to create with the board, in order.
    #[serde(default)]
    pub columns: Vec<NewColumnSpec>,
    #[serde(default)]
    pub placement: Placement,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateBoardInput {
    #[serde(default)]
    #[ts(optional)]
    pub name: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub color_key: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreateColumnInput {
    pub board_id: String,
    pub name: String,
    #[serde(default)]
    #[ts(optional)]
    pub color_key: Option<String>,
    #[serde(default)]
    pub marks_complete: bool,
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub wip_limit: Option<i64>,
    #[serde(default)]
    pub placement: Placement,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateColumnInput {
    #[serde(default)]
    #[ts(optional)]
    pub name: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[ts(optional)]
    pub color_key: Option<Option<String>>,
    #[serde(default)]
    #[ts(optional)]
    pub marks_complete: Option<bool>,
    #[serde(default, deserialize_with = "double_option")]
    #[ts(optional, type = "number | null")]
    pub wip_limit: Option<Option<i64>>,
}

/// Where a new task goes on a board.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BoardPlacement {
    pub board_id: String,
    /// Defaults to the board's first column (or first "marks complete" column for a
    /// completed task).
    #[serde(default)]
    #[ts(optional)]
    pub column_id: Option<String>,
    #[serde(default)]
    pub placement: Placement,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreateTaskInput {
    pub title: String,
    #[serde(default)]
    #[ts(optional)]
    pub description_md: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub assignee_person_id: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub due_at: Option<String>,
    #[serde(default)]
    pub due_has_time: bool,
    /// Boards to put the task on right away.
    #[serde(default)]
    pub boards: Vec<BoardPlacement>,
    #[serde(default)]
    #[ts(optional)]
    pub source: Option<TaskSource>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TaskSource {
    #[ts(optional)]
    pub meeting_id: Option<String>,
    #[ts(optional)]
    pub quote: Option<String>,
    #[ts(optional, type = "number")]
    pub start_ms: Option<i64>,
    #[ts(optional, type = "number")]
    pub end_ms: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateTaskInput {
    #[serde(default)]
    #[ts(optional)]
    pub title: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub description_md: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[ts(optional)]
    pub assignee_person_id: Option<Option<String>>,
    /// Set or clear the due date. `dueHasTime` says whether it includes a time.
    #[serde(default, deserialize_with = "double_option")]
    #[ts(optional)]
    pub due_at: Option<Option<String>>,
    #[serde(default)]
    #[ts(optional)]
    pub due_has_time: Option<bool>,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TaskFilter {
    #[serde(default)]
    #[ts(optional)]
    pub board_id: Option<String>,
    /// Default: true.
    #[serde(default)]
    #[ts(optional)]
    pub include_completed: Option<bool>,
    #[serde(default)]
    #[ts(optional)]
    pub assignee_person_id: Option<String>,
    /// Only tasks that are on no board. Default: false.
    #[serde(default)]
    #[ts(optional)]
    pub without_board: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreatePropertyInput {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: PropertyType,
    #[serde(default)]
    #[ts(optional)]
    pub config: Option<Value>,
    #[serde(default)]
    pub options: Vec<NewOptionSpec>,
    #[serde(default)]
    pub placement: Placement,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewOptionSpec {
    pub label: String,
    pub color_key: String,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdatePropertyInput {
    #[serde(default)]
    #[ts(optional)]
    pub name: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub config: Option<Value>,
    /// Set or clear (`null`) the default value for new tasks.
    #[serde(default, deserialize_with = "double_option")]
    #[ts(optional)]
    pub default_value: Option<Option<Value>>,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateOptionInput {
    #[serde(default)]
    #[ts(optional)]
    pub label: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub color_key: Option<String>,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SetBoardPropertyInput {
    pub board_id: String,
    pub property_id: String,
    /// Default: true.
    #[serde(default)]
    #[ts(optional)]
    pub show_on_card: Option<bool>,
    /// Default: true.
    #[serde(default)]
    #[ts(optional)]
    pub show_in_list: Option<bool>,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PersonInput {
    pub display_name: String,
    #[serde(default)]
    #[ts(optional)]
    pub organization: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub email: Option<String>,
    #[serde(default)]
    pub aliases: Vec<String>,
    #[serde(default)]
    #[ts(optional)]
    pub notes: Option<String>,
}

// ---------------------------------------------------------------------------
// Meetings
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type, TS)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
#[ts(export)]
pub enum MeetingStatus {
    Recording,
    Waiting,
    Processing,
    Ready,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type, TS)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
#[ts(export)]
pub enum TranscriptQuality {
    Live,
    Fine,
    Rough,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type, TS)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
#[ts(export)]
pub enum Channel {
    Mic,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type, TS)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
#[ts(export)]
pub enum Pass {
    Live,
    Fine,
}

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Meeting {
    pub id: String,
    pub title: Option<String>,
    pub language: String,
    pub status: MeetingStatus,
    pub transcript: TranscriptQuality,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub notes_md: String,
    pub summary: Option<String>,
    pub analysis_error: Option<String>,
    /// "Who's who?" is finished or skipped.
    pub speakers_done: bool,
    /// People in the room share the mic (room voices); otherwise the mic is the user.
    pub hybrid: bool,
    /// The transcript differs from what the last analysis read.
    pub analysis_outdated: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MeetingSummary {
    pub id: String,
    pub title: Option<String>,
    pub status: MeetingStatus,
    pub transcript: TranscriptQuality,
    pub started_at: String,
    pub ended_at: Option<String>,
    /// Suggestions waiting for review.
    #[ts(type = "number")]
    pub pending_suggestions: i64,
}

/// Ordinal 0 is the live microphone speaker; in a Hybrid meeting the fine pass splits
/// the mic into room voices 1..n ("Rummet n"). System-audio speakers are 1..n ("Talare n").
#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MeetingSpeaker {
    pub id: String,
    pub meeting_id: String,
    pub channel: Channel,
    #[ts(type = "number")]
    pub ordinal: i64,
    pub person_id: Option<String>,
    /// Up to three of the speaker's longest lines (≥ 4 words) of the current pass,
    /// longest first; filled by `meeting_get`.
    #[sqlx(skip)]
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Segment {
    pub id: String,
    pub meeting_id: String,
    pub speaker_id: Option<String>,
    pub channel: Channel,
    pub pass: Pass,
    #[ts(type = "number")]
    pub start_ms: i64,
    #[ts(type = "number")]
    pub end_ms: i64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MeetingDetail {
    pub meeting: Meeting,
    pub speakers: Vec<MeetingSpeaker>,
    pub segments: Vec<Segment>,
    /// Decisions and open questions of the last analysis, in order.
    pub items: Vec<MeetingItem>,
    #[ts(type = "number")]
    pub pending_suggestions: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MeetingHit {
    pub meeting_id: String,
    pub title: Option<String>,
    pub snippet: String,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CreateMeetingInput {
    #[serde(default)]
    #[ts(optional)]
    pub title: Option<String>,
    pub language: String,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateMeetingInput {
    /// `null` clears the title.
    #[serde(default, deserialize_with = "double_option")]
    #[ts(optional)]
    pub title: Option<Option<String>>,
    #[serde(default)]
    #[ts(optional)]
    pub language: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub notes_md: Option<String>,
    /// "Hoppa över" in "Who's who?".
    #[serde(default)]
    #[ts(optional)]
    pub speakers_done: Option<bool>,
    /// Only while recording (`hybrid_locked` afterwards).
    #[serde(default)]
    #[ts(optional)]
    pub hybrid: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewSegment {
    pub channel: Channel,
    pub pass: Pass,
    #[ts(type = "number")]
    pub start_ms: i64,
    #[ts(type = "number")]
    pub end_ms: i64,
    pub text: String,
}

/// A segment of the fine pass. `speaker` is the system-audio speaker ordinal (1..n);
/// microphone segments and unattributed system segments leave it empty.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FineSegment {
    pub channel: Channel,
    #[serde(default)]
    #[ts(optional, type = "number")]
    pub speaker: Option<i64>,
    #[ts(type = "number")]
    pub start_ms: i64,
    #[ts(type = "number")]
    pub end_ms: i64,
    pub text: String,
}

// ---------------------------------------------------------------------------
// Transcript corrections and the word list
// ---------------------------------------------------------------------------

/// The run of words a correction changed, as typed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WordChange {
    pub from: String,
    pub to: String,
}

/// A text as it was before a correction.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TextRestore {
    pub id: String,
    pub text: String,
}

/// The inverse of one correction: segment texts, item and suggestion quotes and the
/// word it added to the word list.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CorrectionUndo {
    pub meeting_id: String,
    pub segments: Vec<TextRestore>,
    pub items: Vec<TextRestore>,
    pub suggestions: Vec<TextRestore>,
    pub vocabulary_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SegmentCorrection {
    pub segment: Segment,
    /// The one run of words that changed, if the edit was one.
    pub change: Option<WordChange>,
    /// Further occurrences of `change.from` in the meeting's transcript.
    #[ts(type = "number")]
    pub others: i64,
    pub undo: CorrectionUndo,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Correction {
    /// The segments that changed.
    pub segments: Vec<Segment>,
    pub undo: CorrectionUndo,
}

#[derive(Debug, Clone, PartialEq, Serialize, FromRow, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct VocabularyEntry {
    pub id: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct VocabularyState {
    pub entries: Vec<VocabularyEntry>,
    /// Words and names that don't fit in the transcription prompt.
    pub left_out: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type, TS)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
#[ts(export)]
pub enum QuoteSource {
    Transcript,
    Notes,
}

/// The evidence behind a decision, question or suggestion: words found verbatim (after
/// `extract::normalize`) in the transcript or in one line of the user's notes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Quote {
    pub text: String,
    pub source: QuoteSource,
    /// First segment of the match (transcript quotes).
    pub segment_id: Option<String>,
    pub speaker_id: Option<String>,
    #[ts(type = "number | null")]
    pub start_ms: Option<i64>,
    #[ts(type = "number | null")]
    pub end_ms: Option<i64>,
    /// 1-based line in `notes_md` (notes quotes).
    #[ts(type = "number | null")]
    pub note_line: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type, TS)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
#[ts(export)]
pub enum ItemKind {
    Decision,
    Question,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewItem {
    pub kind: ItemKind,
    pub text: String,
    pub quote: Quote,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewSuggestion {
    pub title: String,
    pub description_md: Option<String>,
    pub assignee_person_id: Option<String>,
    /// An unnamed speaker who committed; becomes a person when the speaker is named.
    pub assignee_speaker_id: Option<String>,
    /// Date only, `YYYY-MM-DD`.
    pub due_at: Option<String>,
    pub board_id: Option<String>,
    pub quote: Quote,
}

/// What one analysis run produces for a meeting, after the extraction rules.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Analysis {
    pub summary: String,
    pub items: Vec<NewItem>,
    pub suggestions: Vec<NewSuggestion>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MeetingItem {
    pub id: String,
    pub meeting_id: String,
    pub kind: ItemKind,
    pub text: String,
    pub quote: Quote,
    #[ts(type = "number")]
    pub position: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type, TS)]
#[serde(rename_all = "snake_case")]
#[sqlx(rename_all = "snake_case")]
#[ts(export)]
pub enum SuggestionStatus {
    Pending,
    Accepted,
    Dismissed,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Suggestion {
    pub id: String,
    pub meeting_id: String,
    pub title: String,
    pub description_md: Option<String>,
    pub assignee_person_id: Option<String>,
    pub assignee_speaker_id: Option<String>,
    /// Date only, `YYYY-MM-DD`.
    pub due_at: Option<String>,
    pub board_id: Option<String>,
    pub quote: Quote,
    pub status: SuggestionStatus,
    /// The task an accepted suggestion became.
    pub task_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Edits to a pending suggestion; `null` clears an optional field.
#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UpdateSuggestionInput {
    #[serde(default)]
    #[ts(optional)]
    pub title: Option<String>,
    #[serde(default, deserialize_with = "double_option")]
    #[ts(optional)]
    pub description_md: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    #[ts(optional)]
    pub assignee_person_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    #[ts(optional)]
    pub due_at: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    #[ts(optional)]
    pub board_id: Option<Option<String>>,
}

/// Live and fine-pass transcription model for one language group (model names, as
/// understood by the Parakeet and Whisper engines).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ModelPair {
    pub live: String,
    pub fine: String,
}

impl ModelPair {
    fn swedish() -> Self {
        Self {
            live: "pianissimo-sv-int8".into(),
            fine: "kb-whisper-large-q5_0".into(),
        }
    }

    fn other() -> Self {
        Self {
            live: "parakeet-tdt-0.6b-v3-int8".into(),
            fine: "large-v3-turbo".into(),
        }
    }
}

/// A stored pair with a missing field keeps that slot's default (which differs per
/// language group, so `ModelPair` itself has no single default).
fn pair_or<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
    default: ModelPair,
) -> std::result::Result<ModelPair, D::Error> {
    #[derive(Deserialize)]
    struct Partial {
        live: Option<String>,
        fine: Option<String>,
    }
    let p = Partial::deserialize(deserializer)?;
    Ok(ModelPair {
        live: p.live.unwrap_or(default.live),
        fine: p.fine.unwrap_or(default.fine),
    })
}

fn swedish_pair<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> std::result::Result<ModelPair, D::Error> {
    pair_or(d, ModelPair::swedish())
}

fn other_pair<'de, D: serde::Deserializer<'de>>(d: D) -> std::result::Result<ModelPair, D::Error> {
    pair_or(d, ModelPair::other())
}

/// Meeting preferences, stored by the app in `ui.json` (not in the database).
/// Missing fields fall back to the defaults.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(default, rename_all = "camelCase")]
#[ts(export)]
pub struct MeetingPrefs {
    /// Language code of new meetings.
    pub default_language: String,
    /// Global shortcut that starts or stops a recording.
    pub shortcut: String,
    pub never_keep_audio: bool,
    /// Show a notification when a meeting is ready.
    pub notify_ready: bool,
    /// Models for Swedish meetings.
    #[serde(deserialize_with = "swedish_pair")]
    pub swedish: ModelPair,
    /// Models for every other language.
    #[serde(deserialize_with = "other_pair")]
    pub other: ModelPair,
    /// Ask to record when another app starts using the microphone.
    pub mic_prompt: bool,
    /// Apps the mic prompt never asks about.
    pub mic_prompt_ignored: Vec<IgnoredApp>,
}

impl Default for MeetingPrefs {
    fn default() -> Self {
        Self {
            default_language: "sv".into(),
            shortcut: "Alt+Super+KeyR".into(),
            never_keep_audio: false,
            notify_ready: true,
            swedish: ModelPair::swedish(),
            other: ModelPair::other(),
            mic_prompt: true,
            mic_prompt_ignored: Vec::new(),
        }
    }
}

impl MeetingPrefs {
    /// Adds an app to the mic prompt's ignore list unless its bundle id is already there.
    pub fn ignore_app(&mut self, bundle_id: &str, name: &str) {
        if self
            .mic_prompt_ignored
            .iter()
            .any(|a| a.bundle_id == bundle_id)
        {
            return;
        }
        self.mic_prompt_ignored.push(IgnoredApp {
            bundle_id: bundle_id.into(),
            name: name.into(),
        });
    }
}

/// An app the mic prompt is silenced for; `name` is what the preferences list shows.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct IgnoredApp {
    pub bundle_id: String,
    pub name: String,
}

/// The running recording, if any. `started_at` is the meeting's start (ISO-8601).
/// `mic_device` is the microphone being recorded, stored as "Name (input)" like the
/// device preference; `None` when idle or recording without a microphone.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RecordingStatus {
    pub meeting_id: Option<String>,
    pub paused: bool,
    pub started_at: Option<String>,
    pub mic_device: Option<String>,
}

/// A downloadable model and whether it is on disk. `kind` is "live", "fine" or "diarization".
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ModelStatus {
    pub name: String,
    pub kind: String,
    #[ts(type = "number")]
    pub size_mb: i64,
    pub downloaded: bool,
    pub license: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patch_distinguishes_absent_from_null() {
        let absent: UpdateTaskInput = serde_json::from_str("{}").unwrap();
        assert_eq!(absent.assignee_person_id, None);
        let cleared: UpdateTaskInput =
            serde_json::from_str(r#"{"assigneePersonId":null}"#).unwrap();
        assert_eq!(cleared.assignee_person_id, Some(None));
        let set: UpdateTaskInput = serde_json::from_str(r#"{"assigneePersonId":"p1"}"#).unwrap();
        assert_eq!(set.assignee_person_id, Some(Some("p1".into())));
    }

    #[test]
    fn a_partial_model_pair_keeps_its_slot_defaults() {
        let prefs: MeetingPrefs =
            serde_json::from_str(r#"{"swedish":{"live":"x"},"other":{"fine":"y"}}"#).unwrap();
        let defaults = MeetingPrefs::default();
        assert_eq!(prefs.swedish.live, "x");
        assert_eq!(prefs.swedish.fine, defaults.swedish.fine);
        assert_eq!(prefs.other.live, defaults.other.live);
        assert_eq!(prefs.other.fine, "y");
    }

    #[test]
    fn preferences_saved_before_notify_ready_still_notify() {
        let prefs: MeetingPrefs = serde_json::from_str(r#"{"neverKeepAudio":true}"#).unwrap();
        assert!(prefs.notify_ready);
        let off: MeetingPrefs = serde_json::from_str(r#"{"notifyReady":false}"#).unwrap();
        assert!(!off.notify_ready);
    }

    #[test]
    fn mic_prompt_defaults_on_with_no_ignored_apps() {
        let prefs: MeetingPrefs = serde_json::from_str(r#"{"neverKeepAudio":true}"#).unwrap();
        assert!(prefs.mic_prompt);
        assert!(prefs.mic_prompt_ignored.is_empty());
    }

    #[test]
    fn ignoring_an_app_twice_keeps_one_entry() {
        let mut prefs = MeetingPrefs::default();
        prefs.ignore_app("com.apple.VoiceMemos", "Voice Memos");
        prefs.ignore_app("com.apple.VoiceMemos", "Röstmemon");
        assert_eq!(
            prefs.mic_prompt_ignored,
            vec![IgnoredApp {
                bundle_id: "com.apple.VoiceMemos".into(),
                name: "Voice Memos".into()
            }]
        );
    }

    #[test]
    fn placement_wire_format() {
        let p: Placement = serde_json::from_str(r#"{"kind":"after","id":"x"}"#).unwrap();
        assert_eq!(p, Placement::After("x".into()));
        let p: Placement = serde_json::from_str(r#"{"kind":"end"}"#).unwrap();
        assert_eq!(p, Placement::End);
    }
}
