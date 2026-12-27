CREATE TABLE revision_runs(
 id TEXT PRIMARY KEY,
 base TEXT NOT NULL REFERENCES document_versions ON DELETE CASCADE,
 task_id TEXT NOT NULL,task_revision INTEGER NOT NULL,
 provider TEXT NOT NULL,model TEXT NOT NULL, returned_model TEXT, usage TEXT,
 fingerprint TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('running','failed','cancelled','pending','applied','expired','interrupted')),
 output TEXT REFERENCES document_versions ON DELETE CASCADE,
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(task_id,task_revision) REFERENCES writing_tasks ON DELETE CASCADE
) STRICT;
CREATE TABLE revision_proposals(
 run_id TEXT NOT NULL REFERENCES revision_runs ON DELETE CASCADE,
 slot TEXT NOT NULL,start INTEGER NOT NULL,end INTEGER NOT NULL,
 accepted INTEGER CHECK(accepted IN (0,1)),
 PRIMARY KEY(run_id,slot)
) STRICT;
