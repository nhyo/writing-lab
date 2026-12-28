-- One switch per identity. Recording is on until the author turns it off.
CREATE TABLE learning_settings (
  id INTEGER PRIMARY KEY CHECK(id=1),
  record INTEGER NOT NULL DEFAULT 1 CHECK(record IN (0,1))
) STRICT;
INSERT INTO learning_settings(id) VALUES(1);
-- Which parts of a manuscript came from a model. `body` is the text at the last merge or review
-- and `ranges` lists [start,end,source version] within it. `prior` allows a merge to be undone.
CREATE TABLE draft_traces (
  task_id TEXT PRIMARY KEY REFERENCES writing_drafts(task_id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  ranges TEXT NOT NULL CHECK(json_valid(ranges)),
  prior TEXT CHECK(prior IS NULL OR json_valid(prior)),
  pasted TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(pasted)),
  updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
-- A finished comparison. A round without edits is kept: leaving model text alone is evidence too.
CREATE TABLE draft_rounds (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES writing_drafts(task_id) ON DELETE CASCADE,
  before TEXT NOT NULL,
  after TEXT NOT NULL,
  ranges TEXT NOT NULL CHECK(json_valid(ranges)),
  pasted TEXT NOT NULL CHECK(json_valid(pasted)),
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX rounds_task ON draft_rounds(task_id);
-- Deleting a model draft from the history removes what was learned from it.
CREATE TRIGGER forget_model_text AFTER DELETE ON document_versions BEGIN
  DELETE FROM draft_traces WHERE EXISTS(SELECT 1 FROM json_each(ranges) WHERE json_extract(value,'$[2]')=OLD.id);
  DELETE FROM draft_rounds WHERE EXISTS(SELECT 1 FROM json_each(ranges) WHERE json_extract(value,'$[2]')=OLD.id);
END;
