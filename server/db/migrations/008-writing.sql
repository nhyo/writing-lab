CREATE TABLE writing_tasks (
 id TEXT NOT NULL, revision INTEGER NOT NULL, card TEXT NOT NULL CHECK(json_valid(card)),
 saved TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(id,revision)
) STRICT;
CREATE TABLE writing_runs (
 id TEXT PRIMARY KEY, task_id TEXT NOT NULL, revision INTEGER NOT NULL,
 purpose TEXT NOT NULL CHECK(purpose IN ('draft','rules','facts','import')),
 condition TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, returned_model TEXT,
 state TEXT NOT NULL CHECK(state IN ('running','failed','cancelled','done','interrupted')),
 summary TEXT NOT NULL DEFAULT '', usage TEXT CHECK(usage IS NULL OR json_valid(usage)),
 settings TEXT NOT NULL CHECK(json_valid(settings)), fingerprint TEXT NOT NULL,
 output TEXT REFERENCES document_versions ON DELETE SET NULL,
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(task_id,revision) REFERENCES writing_tasks ON DELETE CASCADE
) STRICT;
CREATE TABLE writing_sources (
 run_id TEXT NOT NULL REFERENCES writing_runs ON DELETE CASCADE,
 slot TEXT NOT NULL, kind TEXT NOT NULL,
 version_id TEXT REFERENCES document_versions ON DELETE CASCADE,
 segment_id TEXT REFERENCES document_segments ON DELETE CASCADE,
 material_id TEXT REFERENCES materials ON DELETE CASCADE,
 rule_id TEXT REFERENCES style_rules ON DELETE CASCADE, rule_revision INTEGER,
 preference TEXT, PRIMARY KEY(run_id,slot)
) STRICT;
CREATE INDEX sources_version ON writing_sources(version_id);
CREATE TABLE extracted_rules (
 rule_id TEXT PRIMARY KEY REFERENCES style_rules ON DELETE CASCADE,
 run_id TEXT NOT NULL REFERENCES writing_runs ON DELETE CASCADE
) STRICT;
CREATE TABLE extracted_materials (
 material_id TEXT PRIMARY KEY REFERENCES materials ON DELETE CASCADE,
 run_id TEXT NOT NULL REFERENCES writing_runs ON DELETE CASCADE
) STRICT;
