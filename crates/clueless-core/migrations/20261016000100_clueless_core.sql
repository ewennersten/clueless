-- Clueless core: people, boards, columns, tasks, properties, checklist, comments,
-- activity log and full-text search. Product rules live in docs/SPEC.md.
--
-- Conventions:
--   * ids are lowercase UUID v4 text
--   * timestamps are ISO-8601 UTC text with milliseconds and a trailing Z
--   * `position` columns hold fractional index keys (base-62), compared bytewise

CREATE TABLE people (
    id            TEXT PRIMARY KEY NOT NULL,
    display_name  TEXT NOT NULL,
    organization  TEXT,
    email         TEXT,
    aliases_json  TEXT NOT NULL DEFAULT '[]',
    notes         TEXT,
    is_me         INTEGER NOT NULL DEFAULT 0 CHECK (is_me IN (0, 1)),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

-- Exactly one "Me" person; the UI localizes its label from the flag.
CREATE UNIQUE INDEX people_single_me ON people (is_me) WHERE is_me = 1;

INSERT INTO people (id, display_name, aliases_json, is_me, created_at, updated_at)
VALUES (
    lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
        substr(lower(hex(randomblob(2))), 2) || '-' ||
        substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' ||
        lower(hex(randomblob(6))),
    'Me',
    '[]',
    1,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

CREATE TABLE boards (
    id           TEXT PRIMARY KEY NOT NULL,
    name         TEXT NOT NULL,
    color_key    TEXT NOT NULL,
    position     TEXT NOT NULL,
    archived_at  TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);

CREATE INDEX boards_position ON boards (position);

CREATE TABLE board_columns (
    id              TEXT PRIMARY KEY NOT NULL,
    board_id        TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    color_key       TEXT,
    position        TEXT NOT NULL,
    marks_complete  INTEGER NOT NULL DEFAULT 0 CHECK (marks_complete IN (0, 1)),
    wip_limit       INTEGER CHECK (wip_limit IS NULL OR wip_limit > 0),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    -- Lets board_tasks prove its column belongs to the same board.
    UNIQUE (id, board_id)
);

CREATE INDEX board_columns_board ON board_columns (board_id, position);

CREATE TABLE tasks (
    id                  TEXT PRIMARY KEY NOT NULL,
    title               TEXT NOT NULL,
    description_md      TEXT NOT NULL DEFAULT '',
    assignee_person_id  TEXT REFERENCES people (id) ON DELETE SET NULL,
    due_at              TEXT,
    due_has_time        INTEGER NOT NULL DEFAULT 0 CHECK (due_has_time IN (0, 1)),
    completed_at        TEXT,
    source_meeting_id   TEXT REFERENCES meetings (id) ON DELETE SET NULL,
    source_quote        TEXT,
    source_start_ms     INTEGER,
    source_end_ms       INTEGER,
    archived_at         TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

CREATE INDEX tasks_created ON tasks (created_at);
CREATE INDEX tasks_assignee ON tasks (assignee_person_id);
CREATE INDEX tasks_due ON tasks (due_at);

-- Membership of a task on a board. Column and position are per board; everything
-- else about the task is global.
CREATE TABLE board_tasks (
    board_id   TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    task_id    TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    column_id  TEXT NOT NULL,
    position   TEXT NOT NULL,
    added_at   TEXT NOT NULL,
    PRIMARY KEY (board_id, task_id),
    FOREIGN KEY (column_id, board_id) REFERENCES board_columns (id, board_id)
);

CREATE INDEX board_tasks_column ON board_tasks (board_id, column_id, position);
CREATE INDEX board_tasks_task ON board_tasks (task_id);

CREATE TABLE property_defs (
    id           TEXT PRIMARY KEY NOT NULL,
    name         TEXT NOT NULL,
    type         TEXT NOT NULL CHECK (type IN (
                     'select', 'multi_select', 'checkbox', 'slider', 'number',
                     'text', 'date', 'person', 'url')),
    config_json  TEXT NOT NULL DEFAULT '{}',
    position     TEXT NOT NULL,
    archived_at  TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);

CREATE INDEX property_defs_position ON property_defs (position);

CREATE TABLE property_options (
    id           TEXT PRIMARY KEY NOT NULL,
    property_id  TEXT NOT NULL REFERENCES property_defs (id) ON DELETE CASCADE,
    label        TEXT NOT NULL,
    color_key    TEXT NOT NULL,
    position     TEXT NOT NULL
);

CREATE INDEX property_options_property ON property_options (property_id, position);

CREATE TABLE board_properties (
    board_id      TEXT NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    property_id   TEXT NOT NULL REFERENCES property_defs (id) ON DELETE CASCADE,
    position      TEXT NOT NULL,
    show_on_card  INTEGER NOT NULL DEFAULT 1 CHECK (show_on_card IN (0, 1)),
    show_in_list  INTEGER NOT NULL DEFAULT 1 CHECK (show_in_list IN (0, 1)),
    PRIMARY KEY (board_id, property_id)
);

CREATE INDEX board_properties_board ON board_properties (board_id, position);

-- Values belong to the task, so they survive a board hiding the property.
CREATE TABLE task_property_values (
    task_id      TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    property_id  TEXT NOT NULL REFERENCES property_defs (id) ON DELETE CASCADE,
    value_json   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    PRIMARY KEY (task_id, property_id)
);

CREATE INDEX task_property_values_property ON task_property_values (property_id);

CREATE TABLE checklist_items (
    id          TEXT PRIMARY KEY NOT NULL,
    task_id     TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    parent_id   TEXT REFERENCES checklist_items (id) ON DELETE CASCADE,
    text        TEXT NOT NULL,
    done        INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    position    TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE INDEX checklist_items_task ON checklist_items (task_id, parent_id, position);

CREATE TABLE comments (
    id          TEXT PRIMARY KEY NOT NULL,
    task_id     TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    body_md     TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE INDEX comments_task ON comments (task_id, created_at);

-- Append-only history of every mutation. No foreign key on task_id so the log
-- outlives anything it describes.
CREATE TABLE activity_log (
    id            TEXT PRIMARY KEY NOT NULL,
    task_id       TEXT,
    entity_type   TEXT NOT NULL,
    entity_id     TEXT NOT NULL,
    action        TEXT NOT NULL,
    payload_json  TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT NOT NULL
);

CREATE INDEX activity_log_task ON activity_log (task_id, created_at);
CREATE INDEX activity_log_entity ON activity_log (entity_type, entity_id, created_at);

-- Full-text search over tasks. A regular (self-contained) FTS5 table keyed by
-- task_id, because tasks has a TEXT primary key and its implicit rowid may change on
-- VACUUM. Diacritics are kept so that å/ä/ö stay distinct letters.
CREATE VIRTUAL TABLE tasks_fts USING fts5 (
    task_id UNINDEXED,
    title,
    description_md,
    tokenize = 'unicode61 remove_diacritics 0',
    prefix = '2 3'
);

CREATE TRIGGER tasks_fts_after_insert AFTER INSERT ON tasks BEGIN
    INSERT INTO tasks_fts (task_id, title, description_md)
    VALUES (new.id, new.title, new.description_md);
END;

CREATE TRIGGER tasks_fts_after_update AFTER UPDATE OF title, description_md ON tasks BEGIN
    UPDATE tasks_fts SET title = new.title, description_md = new.description_md
    WHERE task_id = new.id;
END;

CREATE TRIGGER tasks_fts_after_delete AFTER DELETE ON tasks BEGIN
    DELETE FROM tasks_fts WHERE task_id = old.id;
END;
