CREATE TABLE experiment_pairs(
 id TEXT PRIMARY KEY,
 pair_key TEXT NOT NULL UNIQUE,
 first_version TEXT NOT NULL REFERENCES document_versions ON DELETE CASCADE,
 second_version TEXT NOT NULL REFERENCES document_versions ON DELETE CASCADE,
 strict INTEGER NOT NULL CHECK(strict IN (0,1)),
 result TEXT CHECK(json_valid(result)),
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 revealed TEXT
) STRICT;
