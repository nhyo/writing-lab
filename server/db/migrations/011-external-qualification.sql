-- Self-check scores are retained for comparison only. No legacy label is a pass.
CREATE TABLE version_reports (
  version_id TEXT PRIMARY KEY REFERENCES document_versions(id) ON DELETE CASCADE,
  gptzero TEXT CHECK(gptzero IN ('Human','Mixed','AI')),
  turnitin TEXT CHECK(turnitin IN ('pass','fail')),
  passed INTEGER GENERATED ALWAYS AS (coalesce(gptzero='Human' OR turnitin='pass',0)) VIRTUAL,
  CHECK(gptzero IS NOT NULL OR turnitin IS NOT NULL)
) STRICT;

DROP VIEW style_candidates;
CREATE VIEW style_candidates AS
 SELECT d.current_id AS version_id FROM documents d
 WHERE d.enabled=1 AND (
   (d.area='library' AND d.origin='original') OR
   (d.area IN ('library','history') AND d.origin IN ('ai','unknown')
    AND d.language='zh-CN' AND EXISTS (
      SELECT 1 FROM version_reports c WHERE c.version_id=d.current_id AND c.passed=1
    ))
 );
