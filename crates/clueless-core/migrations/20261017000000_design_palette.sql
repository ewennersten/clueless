-- Phase 1B: the board palette becomes the design's ten colors (SPEC, Theming).
-- Old keys map to the nearest new color; anything unknown falls back to cobalt.
CREATE TEMP TABLE palette_map (old TEXT PRIMARY KEY, new TEXT NOT NULL);
INSERT INTO palette_map (old, new) VALUES
    ('gray', 'cobalt'), ('slate', 'indigo'), ('brown', 'plum'), ('orange', 'tangerine'),
    ('yellow', 'lemon'), ('green', 'lime'), ('teal', 'pine'), ('blue', 'cobalt'),
    ('indigo', 'indigo'), ('purple', 'grape'), ('pink', 'orchid'), ('red', 'signal'),
    ('plum', 'plum'), ('tangerine', 'tangerine'), ('pine', 'pine'), ('signal', 'signal'),
    ('grape', 'grape'), ('cobalt', 'cobalt'), ('orchid', 'orchid'), ('lemon', 'lemon'),
    ('lime', 'lime');

UPDATE boards
SET color_key = COALESCE((SELECT new FROM palette_map WHERE old = boards.color_key), 'cobalt');

UPDATE board_columns
SET color_key = COALESCE((SELECT new FROM palette_map WHERE old = board_columns.color_key), 'cobalt')
WHERE color_key IS NOT NULL;

UPDATE property_options
SET color_key = COALESCE((SELECT new FROM palette_map WHERE old = property_options.color_key), 'cobalt');

DROP TABLE palette_map;
