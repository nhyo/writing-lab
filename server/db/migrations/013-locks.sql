CREATE TABLE locked_ranges (
 version_id TEXT NOT NULL REFERENCES document_versions ON DELETE CASCADE,
 start INTEGER NOT NULL CHECK(start>=0),
 end INTEGER NOT NULL CHECK(end>start),
 PRIMARY KEY(version_id,start)
) STRICT;
