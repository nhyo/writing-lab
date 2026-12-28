-- Only accepted hunks are stored. Deleting the history version removes its audit trail.
CREATE TABLE draft_merges (
  task_id TEXT NOT NULL REFERENCES writing_drafts(task_id) ON DELETE CASCADE,
  edit INTEGER NOT NULL,
  source TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  patches TEXT NOT NULL CHECK(json_valid(patches)),
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  undone INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(task_id, edit)
) STRICT;
