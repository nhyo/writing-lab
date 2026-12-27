CREATE TABLE baseline_samples (
 version_id TEXT PRIMARY KEY REFERENCES document_versions(id) ON DELETE CASCADE,
 cohort TEXT NOT NULL CHECK(cohort IN ('original','plain','example','profile','combined','edited','unknown')),
 batch TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE external_checks (
 id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES baseline_samples ON DELETE CASCADE,
 checked_on TEXT NOT NULL, tool_version TEXT NOT NULL, mode TEXT NOT NULL,
 label TEXT NOT NULL CHECK(label IN ('Human','AI Polished','Mixed','AI','其他')),
 confidence REAL CHECK(confidence BETWEEN 0 AND 100),
 language TEXT NOT NULL, genre TEXT NOT NULL, note TEXT NOT NULL,
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX checks_by_version ON external_checks(version_id,checked_on DESC);
