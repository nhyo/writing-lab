-- Rules the author brought back from an outside tool. The pasted reply itself is not kept.
CREATE TABLE imported_rules (
 rule_id TEXT PRIMARY KEY REFERENCES style_rules ON DELETE CASCADE,
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
