-- Phase 2: meetings, speakers and transcript segments.

-- Replace the empty placeholder left by the previous migration; tasks.source_meeting_id
-- resolves its REFERENCES by name, so it follows the new table.
DROP TABLE meetings;

CREATE TABLE meetings (
    id              TEXT PRIMARY KEY NOT NULL,
    title           TEXT,
    language        TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'recording'
                    CHECK (status IN ('recording', 'waiting', 'processing', 'ready')),
    transcript      TEXT NOT NULL DEFAULT 'live'
                    CHECK (transcript IN ('live', 'fine', 'rough')),
    started_at      TEXT NOT NULL,
    ended_at        TEXT,
    notes_md        TEXT NOT NULL DEFAULT '',
    summary         TEXT,
    analysis_error  TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE INDEX meetings_started ON meetings (started_at);

-- ordinal 0 is the microphone (the user); system-audio speakers are 1..n.
CREATE TABLE meeting_speakers (
    id          TEXT PRIMARY KEY NOT NULL,
    meeting_id  TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    channel     TEXT NOT NULL CHECK (channel IN ('mic', 'system')),
    ordinal     INTEGER NOT NULL,
    person_id   TEXT REFERENCES people (id) ON DELETE SET NULL,
    UNIQUE (meeting_id, channel, ordinal)
);

CREATE TABLE transcript_segments (
    id          TEXT PRIMARY KEY NOT NULL,
    meeting_id  TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    speaker_id  TEXT REFERENCES meeting_speakers (id) ON DELETE SET NULL,
    channel     TEXT NOT NULL CHECK (channel IN ('mic', 'system')),
    pass        TEXT NOT NULL CHECK (pass IN ('live', 'fine')),
    start_ms    INTEGER NOT NULL,
    end_ms      INTEGER NOT NULL,
    text        TEXT NOT NULL
);

CREATE INDEX transcript_segments_meeting ON transcript_segments (meeting_id, start_ms);

-- Full-text search, same tokenizer as tasks_fts (å/ä/ö stay distinct letters).
CREATE VIRTUAL TABLE meetings_fts USING fts5 (
    meeting_id UNINDEXED,
    title,
    notes_md,
    tokenize = 'unicode61 remove_diacritics 0',
    prefix = '2 3'
);

CREATE TRIGGER meetings_fts_after_insert AFTER INSERT ON meetings BEGIN
    INSERT INTO meetings_fts (meeting_id, title, notes_md)
    VALUES (new.id, COALESCE(new.title, ''), new.notes_md);
END;

CREATE TRIGGER meetings_fts_after_update AFTER UPDATE OF title, notes_md ON meetings BEGIN
    UPDATE meetings_fts SET title = COALESCE(new.title, ''), notes_md = new.notes_md
    WHERE meeting_id = new.id;
END;

CREATE TRIGGER meetings_fts_after_delete AFTER DELETE ON meetings BEGIN
    DELETE FROM meetings_fts WHERE meeting_id = old.id;
END;

CREATE VIRTUAL TABLE segments_fts USING fts5 (
    segment_id UNINDEXED,
    meeting_id UNINDEXED,
    text,
    tokenize = 'unicode61 remove_diacritics 0',
    prefix = '2 3'
);

CREATE TRIGGER segments_fts_after_insert AFTER INSERT ON transcript_segments BEGIN
    INSERT INTO segments_fts (segment_id, meeting_id, text)
    VALUES (new.id, new.meeting_id, new.text);
END;

CREATE TRIGGER segments_fts_after_update AFTER UPDATE OF text ON transcript_segments BEGIN
    UPDATE segments_fts SET text = new.text WHERE segment_id = new.id;
END;

CREATE TRIGGER segments_fts_after_delete AFTER DELETE ON transcript_segments BEGIN
    DELETE FROM segments_fts WHERE segment_id = old.id;
END;
