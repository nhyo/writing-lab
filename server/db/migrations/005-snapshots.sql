CREATE TABLE style_profile_snapshots (
 id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES style_profiles ON DELETE CASCADE,
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, size INTEGER NOT NULL,
 preferences TEXT NOT NULL CHECK(json_valid(preferences)), definition TEXT NOT NULL
) STRICT;
CREATE TABLE snapshot_sources (
 snapshot TEXT NOT NULL REFERENCES style_profile_snapshots ON DELETE CASCADE,
 version_id TEXT NOT NULL REFERENCES document_versions ON DELETE CASCADE,
 selection TEXT NOT NULL, PRIMARY KEY(snapshot,version_id)
) STRICT;
CREATE TABLE snapshot_rules (
 snapshot TEXT NOT NULL REFERENCES style_profile_snapshots ON DELETE CASCADE,
 rule_id TEXT NOT NULL, revision INTEGER NOT NULL,
 PRIMARY KEY(snapshot,rule_id), FOREIGN KEY(rule_id,revision) REFERENCES style_rule_versions ON DELETE CASCADE
) STRICT;
CREATE TABLE style_omissions (
 profile_id TEXT NOT NULL REFERENCES style_profiles ON DELETE CASCADE,
 document_id TEXT NOT NULL REFERENCES documents ON DELETE CASCADE,
 PRIMARY KEY(profile_id,document_id)
) STRICT;
