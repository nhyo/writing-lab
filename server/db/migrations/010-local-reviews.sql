-- Preserve earlier installations' annotations without keeping a second review workflow.
CREATE TABLE archived_annotations (
 version_id TEXT PRIMARY KEY REFERENCES document_versions ON DELETE CASCADE,
 data TEXT NOT NULL
) STRICT;
INSERT INTO archived_annotations
SELECT b.version_id,json_object('cohort',b.cohort,'batch',b.batch,'revision',b.revision,'reports',
 (SELECT json_group_array(json_object('id',id,'date',checked_on,'tool',tool_version,'mode',mode,
 'label',label,'confidence',confidence,'language',language,'genre',genre,'note',note,'created',created))
 FROM external_checks WHERE version_id=b.version_id))
FROM baseline_samples b;
DROP TABLE external_checks;
DROP TABLE baseline_samples;

CREATE TABLE local_reviews (
 version_id TEXT PRIMARY KEY REFERENCES document_versions ON DELETE CASCADE,
 model TEXT NOT NULL, tokens INTEGER NOT NULL CHECK(tokens>0),
 scores TEXT NOT NULL, human REAL NOT NULL CHECK(human BETWEEN 0 AND 1),
 label TEXT NOT NULL CHECK(label IN ('Human','AI')),
 CHECK((label='Human')=(human>=0.5))
) STRICT;

CREATE VIEW style_candidates AS
 SELECT d.current_id AS version_id FROM documents d
 WHERE d.enabled=1 AND (
 (d.area='library' AND d.origin='original') OR
 (d.area IN ('library','history') AND d.origin IN ('ai','unknown')
 AND d.language='zh-CN' AND EXISTS (
   SELECT 1 FROM local_reviews c WHERE c.version_id=d.current_id AND c.label='Human'
 )));
