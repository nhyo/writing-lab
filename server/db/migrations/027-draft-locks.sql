-- Wording the author has locked in a draft. The text itself is kept, not a position, so the lock
-- follows it while the rest of the draft is edited, and covers every identical occurrence.
CREATE TABLE draft_locks (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES writing_drafts(task_id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK(length(text) BETWEEN 2 AND 500),
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(task_id, text)
) STRICT;
