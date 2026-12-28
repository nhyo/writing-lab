-- Local style suggestions have no generated document. Historical runs retain
-- their foreign key and deletion behavior.
CREATE TABLE draft_merges_next (
  task_id TEXT NOT NULL REFERENCES writing_drafts(task_id) ON DELETE CASCADE,
  edit INTEGER NOT NULL,
  source TEXT REFERENCES document_versions(id) ON DELETE CASCADE,
  patches TEXT NOT NULL CHECK(json_valid(patches)),
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  undone INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(task_id, edit)
) STRICT;
INSERT INTO draft_merges_next SELECT task_id,edit,source,patches,created,undone FROM draft_merges;
DROP TABLE draft_merges;
ALTER TABLE draft_merges_next RENAME TO draft_merges;
