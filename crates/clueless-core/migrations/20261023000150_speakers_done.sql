-- "Who's who?" is finished (every speaker named) or skipped.
ALTER TABLE meetings ADD COLUMN speakers_done INTEGER NOT NULL DEFAULT 0;
