-- Comments can point at an exact spot, moment or drawing on one file.
-- x, y and drawing points run from 0 to 1000 across and down the picture, so they fit any screen size.
ALTER TABLE comments ADD COLUMN file_id TEXT REFERENCES files(id) ON DELETE SET NULL;
ALTER TABLE comments ADD COLUMN at_ms INTEGER;   -- video and audio: where in the timeline
ALTER TABLE comments ADD COLUMN x INTEGER;
ALTER TABLE comments ADD COLUMN y INTEGER;
ALTER TABLE comments ADD COLUMN drawing TEXT;    -- JSON: one [x, y, x, y, ...] list per stroke
