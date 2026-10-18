-- Phase 1B: saved list view settings per board (sort, filters, grouping, hidden
-- fields), as JSON in the shape of model::ListSettings.
CREATE TABLE board_view_settings (
    board_id   TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    list_json  TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
