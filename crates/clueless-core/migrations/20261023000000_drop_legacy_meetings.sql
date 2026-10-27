-- Phase 2 replaces the Meetily meeting model. The four test meetings are
-- deleted (maintainer-approved); tasks.source_meeting_id is set NULL by its FK.
-- `settings` and `transcript_settings` stay.

DROP TABLE transcripts;
DROP TABLE summary_processes;
DROP TABLE transcript_chunks;
DROP TABLE meeting_notes;
DROP TABLE meetings;

-- Placeholder: tasks.source_meeting_id still REFERENCES meetings (id), and SQLite
-- fails every task insert while that parent table does not exist. The phase 2
-- schema migration must `DROP TABLE meetings;` (empty, so nothing is unlinked)
-- before it creates the real table.
CREATE TABLE meetings (id TEXT PRIMARY KEY);
