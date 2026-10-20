-- Which fields cards show. A board sets the default for its cards' built-in fields
-- (properties use board_properties.show_on_card); a task can override any field,
-- built-in or property, on every board it is on.
CREATE TABLE board_card_settings (
    board_id   TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    card_json  TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE task_card_fields (
    task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    field      TEXT NOT NULL,
    show       INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (task_id, field)
);
