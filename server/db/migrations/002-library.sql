CREATE TABLE source_files (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL,
  digest TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'ready'
) STRICT;

CREATE TABLE documents (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users,
  title TEXT NOT NULL, language TEXT NOT NULL, genre TEXT NOT NULL,
  metadata TEXT NOT NULL CHECK(json_valid(metadata)),
  area TEXT NOT NULL CHECK(area IN ('library','legacy','history')),
  origin TEXT NOT NULL, basis TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  current_id TEXT, revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(id,current_id) REFERENCES document_versions(document_id,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE document_versions (
  id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents ON DELETE CASCADE,
  number INTEGER NOT NULL, parent_id TEXT, restored_from TEXT,
  file_id TEXT REFERENCES source_files, body TEXT NOT NULL, digest TEXT NOT NULL,
  origin TEXT NOT NULL, parser TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  style_rev INTEGER NOT NULL DEFAULT 0, material_rev INTEGER NOT NULL DEFAULT 0,
  UNIQUE(document_id,number), UNIQUE(document_id,id),
  FOREIGN KEY(document_id,parent_id) REFERENCES document_versions(document_id,id),
  FOREIGN KEY(document_id,restored_from) REFERENCES document_versions(document_id,id)
) STRICT;
CREATE INDEX by_content ON document_versions(digest);
CREATE TRIGGER immutable_body BEFORE UPDATE OF body,digest,document_id,number,parent_id ON document_versions
BEGIN SELECT RAISE(ABORT,'immutable version'); END;

CREATE TABLE document_relations (
  source_id TEXT NOT NULL, source_version TEXT NOT NULL,
  target_id TEXT NOT NULL, target_version TEXT NOT NULL, kind TEXT NOT NULL,
  PRIMARY KEY(source_id,target_id,kind), CHECK(source_id <> target_id),
  FOREIGN KEY(source_id,source_version) REFERENCES document_versions(document_id,id) ON DELETE CASCADE,
  FOREIGN KEY(target_id,target_version) REFERENCES document_versions(document_id,id) ON DELETE CASCADE
) STRICT;

CREATE TABLE document_segments (
  id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES document_versions ON DELETE CASCADE,
  parent_id TEXT, kind TEXT NOT NULL CHECK(kind IN ('paragraph','sentence')),
  ordinal INTEGER NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL CHECK(end>start AND start>=0),
  origin TEXT NOT NULL DEFAULT 'inherit',
  UNIQUE(version_id,id), UNIQUE(version_id,kind,ordinal),
  FOREIGN KEY(version_id,parent_id) REFERENCES document_segments(version_id,id) ON DELETE CASCADE
) STRICT;

CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE) STRICT;
CREATE TABLE document_tags (
  document_id TEXT NOT NULL REFERENCES documents ON DELETE CASCADE, tag_id TEXT NOT NULL REFERENCES tags,
  PRIMARY KEY(document_id,tag_id)
) STRICT;

-- 第一阶段只记录本地排除。外发、跨体裁和逐字复用始终关闭。
CREATE TABLE source_permissions (
  document_id TEXT NOT NULL REFERENCES documents ON DELETE CASCADE,
  version_id TEXT, segment_id TEXT, purpose TEXT NOT NULL CHECK(purpose IN ('style','material')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK((segment_id IS NULL) = (version_id IS NULL)),
  FOREIGN KEY(document_id,version_id) REFERENCES document_versions(document_id,id) ON DELETE CASCADE,
  FOREIGN KEY(version_id,segment_id) REFERENCES document_segments(version_id,id) ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX unique_exclusion ON source_permissions(document_id,ifnull(segment_id,''),purpose);

CREATE TABLE analysis_jobs (
  id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES document_versions ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('style','material')), revision INTEGER NOT NULL,
  method TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('waiting','done','invalid','excluded')),
  result_count INTEGER, CHECK((status='done') = (result_count IS NOT NULL)),
  UNIQUE(version_id,purpose,revision)
) STRICT;
CREATE TABLE style_profiles (
  id TEXT PRIMARY KEY, language TEXT NOT NULL, genre TEXT NOT NULL, UNIQUE(language,genre)
) STRICT;
CREATE TABLE style_profile_sources (
  profile_id TEXT NOT NULL REFERENCES style_profiles, document_id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL, job_id TEXT NOT NULL UNIQUE REFERENCES analysis_jobs ON DELETE CASCADE,
  FOREIGN KEY(document_id,version_id) REFERENCES document_versions(document_id,id) ON DELETE CASCADE
) STRICT;
CREATE TABLE style_observations (
  job_id TEXT PRIMARY KEY REFERENCES analysis_jobs ON DELETE CASCADE,
  metrics TEXT NOT NULL CHECK(json_valid(metrics)), sentence_count INTEGER NOT NULL, units INTEGER NOT NULL
) STRICT;

CREATE TABLE user_inputs (
  id TEXT PRIMARY KEY, statement TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE materials (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, statement TEXT NOT NULL, owner TEXT NOT NULL,
  event_date TEXT NOT NULL, kind TEXT NOT NULL,
  verification TEXT NOT NULL CHECK(verification IN ('candidate','verified','conflict')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE material_evidence (
  id TEXT PRIMARY KEY, material_id TEXT NOT NULL REFERENCES materials ON DELETE CASCADE,
  segment_id TEXT REFERENCES document_segments ON DELETE CASCADE,
  input_id TEXT REFERENCES user_inputs ON DELETE CASCADE,
  CHECK((segment_id IS NULL) <> (input_id IS NULL)),
  UNIQUE(material_id,segment_id)
) STRICT;
CREATE INDEX evidence_by_segment ON material_evidence(segment_id);
CREATE TABLE import_sessions (
  id TEXT PRIMARY KEY, digest TEXT UNIQUE, format INTEGER NOT NULL,
  details TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE import_items (
  session_id TEXT NOT NULL REFERENCES import_sessions ON DELETE CASCADE,
  list TEXT NOT NULL, ordinal INTEGER NOT NULL, details TEXT NOT NULL,
  version_id TEXT REFERENCES document_versions ON DELETE SET NULL,
  PRIMARY KEY(session_id,list,ordinal)
) STRICT;
CREATE TABLE change_events (
  id INTEGER PRIMARY KEY, target TEXT NOT NULL, action TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
