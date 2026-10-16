-- Baseline schema inherited from Meetily v0.4.1 (MIT, Zackriya Solutions).
--
-- This squashes Meetily's ten migrations into the final shape they produced, minus
-- everything that only served removed features: cloud LLM / transcription API keys,
-- the custom OpenAI-compatible endpoint and the licensing tables. Clueless has no
-- earlier installs, so no data needs migrating.

CREATE TABLE meetings (
    id           TEXT PRIMARY KEY,
    title        TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    folder_path  TEXT
);

CREATE TABLE transcripts (
    id                TEXT PRIMARY KEY,
    meeting_id        TEXT NOT NULL,
    transcript        TEXT NOT NULL,
    timestamp         TEXT NOT NULL,
    summary           TEXT,
    action_items      TEXT,
    key_points        TEXT,
    -- Seconds from recording start, for audio/transcript sync
    audio_start_time  REAL,
    audio_end_time    REAL,
    duration          REAL,
    -- 'mic' or 'system'
    speaker           TEXT,
    FOREIGN KEY (meeting_id) REFERENCES meetings (id) ON DELETE CASCADE
);

CREATE TABLE summary_processes (
    meeting_id               TEXT PRIMARY KEY,
    status                   TEXT NOT NULL,
    created_at               TEXT NOT NULL,
    updated_at               TEXT NOT NULL,
    error                    TEXT,
    result                   TEXT,
    start_time               TEXT,
    end_time                 TEXT,
    chunk_count              INTEGER DEFAULT 0,
    processing_time          REAL DEFAULT 0.0,
    metadata                 TEXT,
    -- Previous summary, kept while a regeneration runs
    result_backup            TEXT,
    result_backup_timestamp  TEXT,
    FOREIGN KEY (meeting_id) REFERENCES meetings (id) ON DELETE CASCADE
);

CREATE TABLE transcript_chunks (
    meeting_id       TEXT PRIMARY KEY,
    meeting_name     TEXT,
    transcript_text  TEXT NOT NULL,
    model            TEXT NOT NULL,
    model_name       TEXT NOT NULL,
    chunk_size       INTEGER,
    overlap          INTEGER,
    created_at       TEXT NOT NULL,
    FOREIGN KEY (meeting_id) REFERENCES meetings (id) ON DELETE CASCADE
);

-- Summary model configuration (local providers only: built-in engine or Ollama).
CREATE TABLE settings (
    id              TEXT PRIMARY KEY,
    provider        TEXT NOT NULL,
    model           TEXT NOT NULL,
    whisperModel    TEXT NOT NULL,
    ollamaEndpoint  TEXT
);

-- Transcription engine configuration (local engines only).
CREATE TABLE transcript_settings (
    id        TEXT PRIMARY KEY,
    provider  TEXT NOT NULL,
    model     TEXT NOT NULL
);

CREATE TABLE meeting_notes (
    meeting_id      TEXT PRIMARY KEY NOT NULL,
    notes_markdown  TEXT,
    notes_json      TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    FOREIGN KEY (meeting_id) REFERENCES meetings (id) ON DELETE CASCADE
);
