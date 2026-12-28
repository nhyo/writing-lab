-- A suggestion never changes documents.genre_id. It can be deleted and recomputed at any time.
CREATE TABLE genre_suggestions (
  document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  -- Digest of the version and title it was computed from. A different value means it is outdated.
  input TEXT NOT NULL,
  -- Rule version and, when used, the set of confirmed samples.
  method TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('clear','close','weak','language','failed')),
  candidates TEXT NOT NULL CHECK(json_valid(candidates)),
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
