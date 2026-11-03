-- Hybrid meeting: the mic hears people in the room and is diarized into room voices.
ALTER TABLE meetings ADD COLUMN hybrid INTEGER NOT NULL DEFAULT 0;
