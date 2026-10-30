-- Transcript corrections: the word list the fine pass is told to expect, and a flag
-- for "the transcript changed since the last analysis".

CREATE TABLE vocabulary (
    id          TEXT PRIMARY KEY NOT NULL,
    text        TEXT NOT NULL,
    created_at  TEXT NOT NULL
);

-- lower() is ASCII-only in SQLite; the repo also compares with Unicode case folding.
CREATE UNIQUE INDEX vocabulary_text ON vocabulary (lower(text));

ALTER TABLE meetings ADD COLUMN analysis_outdated INTEGER NOT NULL DEFAULT 0;
