CREATE TABLE edit_events(
 id TEXT PRIMARY KEY,
 base TEXT NOT NULL REFERENCES document_versions ON DELETE CASCADE,
 version TEXT NOT NULL REFERENCES document_versions ON DELETE CASCADE,
 old_start INTEGER NOT NULL,old_end INTEGER NOT NULL,new_start INTEGER NOT NULL,new_end INTEGER NOT NULL,
 actor TEXT NOT NULL CHECK(actor IN ('author','model','paste','restore')),
 kind TEXT NOT NULL CHECK(kind IN ('fact','wording','delete','move','unknown','format','restore')),
 method INTEGER NOT NULL DEFAULT 1,
 decision TEXT NOT NULL DEFAULT 'pending',
 topic TEXT, preference_revision INTEGER,
 material TEXT REFERENCES materials ON DELETE SET NULL,
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX edits_version ON edit_events(version);
