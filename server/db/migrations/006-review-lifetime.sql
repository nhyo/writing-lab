-- Keep author decisions tied to immutable sentences across job refreshes.
-- A decision can only be shown for a currently eligible segment.
CREATE TABLE sentence_reviews (
 rule_id TEXT NOT NULL, revision INTEGER NOT NULL,
 segment TEXT NOT NULL REFERENCES document_segments ON DELETE CASCADE,
 verdict TEXT NOT NULL CHECK(verdict IN ('support','counter','unknown')),
 reason TEXT NOT NULL, PRIMARY KEY(rule_id,revision,segment),
 FOREIGN KEY(rule_id,revision) REFERENCES style_rule_versions ON DELETE CASCADE
) STRICT;
INSERT INTO sentence_reviews SELECT rule_id,revision,segment,verdict,reason FROM style_rule_evidence;
DROP TABLE style_rule_evidence;
ALTER TABLE sentence_reviews RENAME TO style_rule_evidence;
CREATE INDEX evidence_segment ON style_rule_evidence(segment);
CREATE INDEX snapshot_version ON snapshot_sources(version_id);
