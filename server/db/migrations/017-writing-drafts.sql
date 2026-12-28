-- Keep the current manuscript out of task cards (which are sent to the model).
CREATE TABLE writing_drafts (
  task_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  edit INTEGER NOT NULL CHECK(edit > 0),
  updated TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now')),
  body TEXT NOT NULL,
  FOREIGN KEY(task_id, revision) REFERENCES writing_tasks(id, revision) ON DELETE CASCADE
) STRICT;
