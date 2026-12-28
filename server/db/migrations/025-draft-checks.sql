-- The latest local check of a draft. It keeps a digest of the text it saw, never the text,
-- so that a result is not mistaken for one about later wording.
CREATE TABLE draft_checks (
  task_id TEXT PRIMARY KEY REFERENCES writing_drafts(task_id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  model TEXT NOT NULL,
  tokens INTEGER NOT NULL CHECK(tokens > 0),
  scores TEXT NOT NULL CHECK(json_valid(scores)),
  human REAL NOT NULL CHECK(human BETWEEN 0 AND 1),
  previous REAL CHECK(previous BETWEEN 0 AND 1)
) STRICT;
