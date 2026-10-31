-- The transcript text the analysis read (segment texts joined with newlines), so
-- "analysis outdated" can mean "the transcript differs from that". NULL = unknown
-- (analysed before this column existed): any correction then marks it outdated.
ALTER TABLE meetings ADD COLUMN analyzed_transcript TEXT;
