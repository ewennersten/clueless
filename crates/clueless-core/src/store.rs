//! The transaction boundary: one method per Tauri command. Each call runs in its own
//! transaction, so a mutation and its activity-log entries commit or roll back
//! together.

use std::collections::BTreeMap;

use serde_json::Value;
use sqlx::SqlitePool;

use crate::activity;
use crate::model::*;
use crate::order::Placement;
use crate::repo::{
    board_tasks, boards, cards, checklist, columns, comments, completion, corrections, meetings,
    people, properties, search, suggestions, tasks, views,
};
use crate::vocabulary_prompt::VocabularyPrompt;
use crate::Result;

#[derive(Clone)]
pub struct Store {
    pool: SqlitePool,
}

/// Run `$body` with `$conn: &mut SqliteConnection` inside a transaction and commit.
macro_rules! tx {
    ($self:ident, |$conn:ident| $body:expr) => {{
        let mut transaction = $self.pool.begin().await?;
        let $conn = &mut *transaction;
        let out = $body;
        transaction.commit().await?;
        Ok(out)
    }};
}

impl Store {
    pub fn new(pool: SqlitePool) -> Self {
        Store { pool }
    }

    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    // --- boards -----------------------------------------------------------

    pub async fn boards_list(&self, include_archived: bool) -> Result<Vec<Board>> {
        tx!(self, |c| boards::list(c, include_archived).await?)
    }
    pub async fn board_create(&self, input: CreateBoardInput) -> Result<Board> {
        tx!(self, |c| boards::create(c, &input).await?)
    }
    pub async fn board_update(&self, id: String, input: UpdateBoardInput) -> Result<Board> {
        tx!(self, |c| boards::update(c, &id, &input).await?)
    }
    pub async fn board_reorder(&self, id: String, placement: Placement) -> Result<Board> {
        tx!(self, |c| boards::reorder(c, &id, &placement).await?)
    }
    pub async fn board_set_archived(&self, id: String, archived: bool) -> Result<Board> {
        tx!(self, |c| boards::set_archived(c, &id, archived).await?)
    }
    pub async fn board_view(&self, id: String) -> Result<BoardView> {
        tx!(self, |c| views::board_view(c, &id).await?)
    }
    pub async fn board_list_settings_set(
        &self,
        id: String,
        settings: ListSettings,
    ) -> Result<ListSettings> {
        tx!(self, |c| views::set_list_settings(c, &id, &settings)
            .await?)
    }

    pub async fn board_card_field_set(
        &self,
        board_id: String,
        field: CardField,
        show: bool,
    ) -> Result<CardFields> {
        tx!(self, |c| cards::set_board_field(c, &board_id, field, show)
            .await?)
    }
    pub async fn task_card_field_set(
        &self,
        task_id: String,
        field: String,
        show: Option<bool>,
    ) -> Result<BTreeMap<String, bool>> {
        tx!(self, |c| cards::set_task_field(c, &task_id, &field, show)
            .await?)
    }

    // --- columns ----------------------------------------------------------

    pub async fn column_create(&self, input: CreateColumnInput) -> Result<Column> {
        tx!(self, |c| columns::create(c, &input).await?)
    }
    pub async fn column_update(&self, id: String, input: UpdateColumnInput) -> Result<Column> {
        tx!(self, |c| columns::update(c, &id, &input).await?)
    }
    pub async fn column_reorder(&self, id: String, placement: Placement) -> Result<Column> {
        tx!(self, |c| columns::reorder(c, &id, &placement).await?)
    }
    pub async fn column_delete(&self, id: String, move_cards_to: Option<String>) -> Result<()> {
        tx!(self, |c| columns::delete(c, &id, move_cards_to.as_deref())
            .await?)
    }

    // --- tasks ------------------------------------------------------------

    pub async fn tasks_list(&self, filter: TaskFilter) -> Result<Vec<TaskSummary>> {
        tx!(self, |c| tasks::list(c, &filter).await?)
    }
    pub async fn task_get(&self, id: String) -> Result<TaskDetail> {
        tx!(self, |c| tasks::detail(c, &id).await?)
    }
    pub async fn task_create(&self, input: CreateTaskInput) -> Result<TaskDetail> {
        tx!(self, |c| {
            let task = tasks::create(c, &input).await?;
            tasks::detail(c, &task.id).await?
        })
    }
    pub async fn task_update(&self, id: String, input: UpdateTaskInput) -> Result<Task> {
        tx!(self, |c| tasks::update(c, &id, &input).await?)
    }
    pub async fn tasks_trash(&self, ids: Vec<String>) -> Result<Vec<Task>> {
        tx!(self, |c| tasks::trash(c, &ids).await?)
    }
    pub async fn tasks_restore(&self, ids: Vec<String>) -> Result<Vec<Task>> {
        tx!(self, |c| tasks::restore(c, &ids).await?)
    }
    pub async fn tasks_delete_forever(&self, ids: Vec<String>) -> Result<()> {
        tx!(self, |c| tasks::delete_forever(c, &ids).await?)
    }
    pub async fn trash_list(&self) -> Result<Vec<TaskSummary>> {
        tx!(self, |c| tasks::trash_list(c).await?)
    }
    pub async fn trash_empty(&self) -> Result<()> {
        tx!(self, |c| tasks::trash_empty(c).await?)
    }
    /// Complete or re-open a task from anywhere (checkbox, list, palette).
    pub async fn task_set_completed(&self, id: String, completed: bool) -> Result<Task> {
        tx!(self, |c| completion::set_completed(c, &id, completed, None)
            .await?)
    }

    // --- board membership -------------------------------------------------

    pub async fn task_add_to_board(
        &self,
        task_id: String,
        input: BoardPlacement,
    ) -> Result<Membership> {
        tx!(self, |c| board_tasks::add(c, &task_id, &input).await?)
    }
    pub async fn task_remove_from_board(&self, task_id: String, board_id: String) -> Result<()> {
        tx!(self, |c| board_tasks::remove(c, &task_id, &board_id)
            .await?)
    }
    pub async fn task_move(
        &self,
        task_id: String,
        board_id: String,
        column_id: String,
        placement: Placement,
    ) -> Result<Membership> {
        tx!(self, |c| board_tasks::move_task(
            c, &task_id, &board_id, &column_id, &placement
        )
        .await?)
    }

    // --- properties -------------------------------------------------------

    pub async fn properties_list(&self, include_archived: bool) -> Result<Vec<PropertyDef>> {
        tx!(self, |c| properties::list(c, include_archived).await?)
    }
    pub async fn property_create(&self, input: CreatePropertyInput) -> Result<PropertyDef> {
        tx!(self, |c| properties::create(c, &input).await?)
    }
    pub async fn property_update(
        &self,
        id: String,
        input: UpdatePropertyInput,
    ) -> Result<PropertyDef> {
        tx!(self, |c| properties::update(c, &id, &input).await?)
    }
    pub async fn property_reorder(&self, id: String, placement: Placement) -> Result<PropertyDef> {
        tx!(self, |c| properties::reorder(c, &id, &placement).await?)
    }
    pub async fn property_set_archived(&self, id: String, archived: bool) -> Result<PropertyDef> {
        tx!(self, |c| properties::set_archived(c, &id, archived).await?)
    }
    pub async fn property_value_count(&self, id: String) -> Result<u32> {
        tx!(self, |c| properties::value_count(c, &id).await?)
    }
    pub async fn property_delete(&self, id: String) -> Result<()> {
        tx!(self, |c| properties::delete(c, &id).await?)
    }
    pub async fn option_create(
        &self,
        property_id: String,
        input: NewOptionSpec,
        placement: Placement,
    ) -> Result<PropertyOption> {
        tx!(self, |c| properties::create_option(
            c,
            &property_id,
            &input,
            &placement
        )
        .await?)
    }
    pub async fn option_update(
        &self,
        id: String,
        input: UpdateOptionInput,
    ) -> Result<PropertyOption> {
        tx!(self, |c| properties::update_option(c, &id, &input).await?)
    }
    pub async fn option_reorder(&self, id: String, placement: Placement) -> Result<PropertyOption> {
        tx!(self, |c| properties::reorder_option(c, &id, &placement)
            .await?)
    }
    pub async fn option_delete(&self, id: String) -> Result<()> {
        tx!(self, |c| properties::delete_option(c, &id).await?)
    }
    pub async fn board_property_set(&self, input: SetBoardPropertyInput) -> Result<BoardProperty> {
        tx!(self, |c| properties::set_on_board(c, &input).await?)
    }
    pub async fn board_property_remove(&self, board_id: String, property_id: String) -> Result<()> {
        tx!(self, |c| properties::remove_from_board(
            c,
            &board_id,
            &property_id
        )
        .await?)
    }
    pub async fn board_property_reorder(
        &self,
        board_id: String,
        property_id: String,
        placement: Placement,
    ) -> Result<BoardProperty> {
        tx!(self, |c| properties::reorder_on_board(
            c,
            &board_id,
            &property_id,
            &placement
        )
        .await?)
    }
    /// `null` clears the value.
    pub async fn property_value_set(
        &self,
        task_id: String,
        property_id: String,
        value: Value,
    ) -> Result<Option<PropertyValue>> {
        tx!(self, |c| properties::set_value(
            c,
            &task_id,
            &property_id,
            &value
        )
        .await?)
    }

    // --- checklist --------------------------------------------------------

    pub async fn checklist_add(
        &self,
        task_id: String,
        parent_id: Option<String>,
        text: String,
        placement: Placement,
    ) -> Result<ChecklistItem> {
        tx!(self, |c| checklist::add(
            c,
            &task_id,
            parent_id.as_deref(),
            &text,
            &placement
        )
        .await?)
    }
    pub async fn checklist_update_text(&self, id: String, text: String) -> Result<ChecklistItem> {
        tx!(self, |c| checklist::update_text(c, &id, &text).await?)
    }
    pub async fn checklist_toggle(&self, id: String, done: bool) -> Result<Vec<ChecklistItem>> {
        tx!(self, |c| checklist::toggle(c, &id, done).await?)
    }
    pub async fn checklist_move(
        &self,
        id: String,
        parent_id: Option<String>,
        placement: Placement,
    ) -> Result<ChecklistItem> {
        tx!(self, |c| checklist::move_item(
            c,
            &id,
            parent_id.as_deref(),
            &placement
        )
        .await?)
    }
    pub async fn checklist_delete(&self, id: String) -> Result<()> {
        tx!(self, |c| checklist::delete(c, &id).await?)
    }

    // --- comments ---------------------------------------------------------

    pub async fn comment_add(&self, task_id: String, body_md: String) -> Result<Comment> {
        tx!(self, |c| comments::add(c, &task_id, &body_md).await?)
    }
    pub async fn comment_update(&self, id: String, body_md: String) -> Result<Comment> {
        tx!(self, |c| comments::update(c, &id, &body_md).await?)
    }
    pub async fn comment_delete(&self, id: String) -> Result<()> {
        tx!(self, |c| comments::delete(c, &id).await?)
    }

    // --- people -----------------------------------------------------------

    pub async fn people_list(&self) -> Result<Vec<Person>> {
        tx!(self, |c| people::list(c).await?)
    }
    pub async fn person_get_me(&self) -> Result<Person> {
        tx!(self, |c| people::get_me(c).await?)
    }
    pub async fn person_create(&self, input: PersonInput) -> Result<Person> {
        tx!(self, |c| people::create(c, &input).await?)
    }
    pub async fn person_update(&self, id: String, input: PersonInput) -> Result<Person> {
        tx!(self, |c| people::update(c, &id, &input).await?)
    }
    pub async fn person_delete(&self, id: String) -> Result<()> {
        tx!(self, |c| people::delete(c, &id).await?)
    }

    // --- meetings ---------------------------------------------------------

    pub async fn meeting_create(&self, input: CreateMeetingInput) -> Result<Meeting> {
        tx!(self, |c| meetings::create(c, &input).await?)
    }
    pub async fn meetings_list(&self) -> Result<Vec<MeetingSummary>> {
        tx!(self, |c| meetings::list(c).await?)
    }
    pub async fn meeting_get(&self, id: String) -> Result<MeetingDetail> {
        tx!(self, |c| meetings::detail(c, &id).await?)
    }
    pub async fn meeting_update(&self, id: String, input: UpdateMeetingInput) -> Result<Meeting> {
        tx!(self, |c| meetings::update(c, &id, &input).await?)
    }
    pub async fn speaker_assign(
        &self,
        id: String,
        person_id: Option<String>,
    ) -> Result<MeetingSpeaker> {
        tx!(self, |c| meetings::assign_speaker(
            c,
            &id,
            person_id.as_deref()
        )
        .await?)
    }
    pub async fn meeting_delete(&self, id: String) -> Result<()> {
        tx!(self, |c| meetings::delete(c, &id).await?)
    }
    pub async fn meeting_set_state(
        &self,
        id: String,
        status: MeetingStatus,
        transcript: Option<TranscriptQuality>,
    ) -> Result<Meeting> {
        tx!(self, |c| meetings::set_state(c, &id, status, transcript)
            .await?)
    }
    pub async fn meeting_end(&self, id: String) -> Result<Meeting> {
        tx!(self, |c| meetings::end(c, &id).await?)
    }
    pub async fn meetings_unfinished(&self) -> Result<Vec<Meeting>> {
        tx!(self, |c| meetings::unfinished(c).await?)
    }
    pub async fn segment_append(&self, meeting_id: String, segment: NewSegment) -> Result<Segment> {
        tx!(self, |c| meetings::append_segment(c, &meeting_id, &segment)
            .await?)
    }
    pub async fn transcript_replace(
        &self,
        meeting_id: String,
        segments: Vec<FineSegment>,
    ) -> Result<()> {
        tx!(self, |c| meetings::replace_transcript(
            c,
            &meeting_id,
            &segments
        )
        .await?)
    }
    pub async fn meetings_search(
        &self,
        query: String,
        limit: Option<i64>,
    ) -> Result<Vec<MeetingHit>> {
        tx!(self, |c| search::search_meetings(
            c,
            &query,
            limit.unwrap_or(50)
        )
        .await?)
    }

    // --- transcript corrections and the word list ----------------------------

    pub async fn segment_correct(
        &self,
        segment_id: String,
        text: String,
    ) -> Result<SegmentCorrection> {
        tx!(self, |c| corrections::correct_segment(
            c,
            &segment_id,
            &text
        )
        .await?)
    }
    pub async fn transcript_apply_word(
        &self,
        meeting_id: String,
        change: WordChange,
        add_to_vocabulary: bool,
    ) -> Result<Correction> {
        tx!(self, |c| corrections::apply_word(
            c,
            &meeting_id,
            &change,
            add_to_vocabulary
        )
        .await?)
    }
    pub async fn transcript_correction_undo(&self, undo: CorrectionUndo) -> Result<Vec<Segment>> {
        tx!(self, |c| corrections::undo(c, &undo).await?)
    }
    pub async fn vocabulary_list(&self) -> Result<VocabularyState> {
        tx!(self, |c| corrections::list_vocabulary(c).await?)
    }
    /// The fine pass's `initial_prompt` for a meeting in `language`.
    pub async fn vocabulary_prompt(&self, language: String) -> Result<VocabularyPrompt> {
        tx!(self, |c| corrections::prompt(c, &language).await?)
    }
    pub async fn vocabulary_add(&self, text: String) -> Result<VocabularyEntry> {
        tx!(self, |c| corrections::add_word(c, &text).await?)
    }
    pub async fn vocabulary_delete(&self, id: String) -> Result<()> {
        tx!(self, |c| corrections::delete_word(c, &id).await?)
    }

    // --- decisions, questions and suggestions -------------------------------

    /// Replace summary, decisions, questions and pending suggestions; clears the error.
    pub async fn meeting_apply_analysis(
        &self,
        meeting_id: String,
        analysis: Analysis,
    ) -> Result<()> {
        tx!(self, |c| suggestions::apply_analysis(
            c,
            &meeting_id,
            &analysis
        )
        .await?)
    }
    pub async fn meeting_analysis_failed(&self, meeting_id: String, message: String) -> Result<()> {
        tx!(self, |c| suggestions::analysis_failed(
            c,
            &meeting_id,
            &message
        )
        .await?)
    }
    /// Pending suggestions, newest meeting first, then by quote time.
    pub async fn suggestions_list(&self, meeting_id: Option<String>) -> Result<Vec<Suggestion>> {
        tx!(self, |c| suggestions::list(c, meeting_id.as_deref())
            .await?)
    }
    pub async fn suggestion_update(
        &self,
        id: String,
        input: UpdateSuggestionInput,
    ) -> Result<Suggestion> {
        tx!(self, |c| suggestions::update(c, &id, &input).await?)
    }
    pub async fn suggestion_accept(&self, id: String) -> Result<TaskDetail> {
        tx!(self, |c| suggestions::accept(c, &id).await?)
    }
    pub async fn suggestion_dismiss(&self, id: String) -> Result<()> {
        tx!(self, |c| suggestions::dismiss(c, &id).await?)
    }
    pub async fn suggestion_restore(&self, id: String) -> Result<Suggestion> {
        tx!(self, |c| suggestions::restore(c, &id).await?)
    }
    pub async fn suggestions_accept_all(&self, meeting_id: String) -> Result<Vec<TaskDetail>> {
        tx!(self, |c| suggestions::accept_all(c, &meeting_id).await?)
    }
    pub async fn inbox_count(&self) -> Result<i64> {
        tx!(self, |c| suggestions::inbox_count(c).await?)
    }

    // --- activity and search ----------------------------------------------

    pub async fn activity_for_task(
        &self,
        task_id: String,
        limit: Option<i64>,
    ) -> Result<Vec<ActivityEntry>> {
        tx!(self, |c| activity::list_for_task(
            c,
            &task_id,
            limit.unwrap_or(200)
        )
        .await?)
    }
    pub async fn search_tasks(&self, query: String, limit: Option<i64>) -> Result<Vec<SearchHit>> {
        tx!(self, |c| search::search_tasks(
            c,
            &query,
            limit.unwrap_or(50)
        )
        .await?)
    }
}
