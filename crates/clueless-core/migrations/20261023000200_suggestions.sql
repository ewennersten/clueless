-- Phase 2: decisions, open questions and task suggestions found by the analysis.
-- A quote is stored flattened in the quote_* columns.

CREATE TABLE meeting_items (
    id                TEXT PRIMARY KEY NOT NULL,
    meeting_id        TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    kind              TEXT NOT NULL CHECK (kind IN ('decision', 'question')),
    text              TEXT NOT NULL,
    quote_text        TEXT NOT NULL,
    quote_source      TEXT NOT NULL CHECK (quote_source IN ('transcript', 'notes')),
    quote_segment_id  TEXT REFERENCES transcript_segments (id) ON DELETE SET NULL,
    quote_speaker_id  TEXT REFERENCES meeting_speakers (id) ON DELETE SET NULL,
    quote_start_ms    INTEGER,
    quote_end_ms      INTEGER,
    quote_note_line   INTEGER,
    position          INTEGER NOT NULL
);

CREATE INDEX meeting_items_meeting ON meeting_items (meeting_id, position);

CREATE TABLE suggestions (
    id                    TEXT PRIMARY KEY NOT NULL,
    meeting_id            TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    title                 TEXT NOT NULL,
    description_md        TEXT,
    assignee_person_id    TEXT REFERENCES people (id) ON DELETE SET NULL,
    -- An unnamed speaker who committed; naming the speaker fills assignee_person_id.
    assignee_speaker_id   TEXT REFERENCES meeting_speakers (id) ON DELETE SET NULL,
    due_at                TEXT,
    board_id              TEXT REFERENCES boards (id) ON DELETE SET NULL,
    quote_text            TEXT NOT NULL,
    quote_source          TEXT NOT NULL CHECK (quote_source IN ('transcript', 'notes')),
    quote_segment_id      TEXT REFERENCES transcript_segments (id) ON DELETE SET NULL,
    quote_speaker_id      TEXT REFERENCES meeting_speakers (id) ON DELETE SET NULL,
    quote_start_ms        INTEGER,
    quote_end_ms          INTEGER,
    quote_note_line       INTEGER,
    status                TEXT NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'accepted', 'dismissed')),
    task_id               TEXT REFERENCES tasks (id) ON DELETE SET NULL,
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL
);

CREATE INDEX suggestions_status_meeting ON suggestions (status, meeting_id);
