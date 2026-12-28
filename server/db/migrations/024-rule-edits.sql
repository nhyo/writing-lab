-- Rules learned from the author's changes to model text. Their evidence is counted from draft_rounds
-- whenever it is needed, so deleting those records removes the support as well.
CREATE TABLE rule_edits (
  rule_id TEXT PRIMARY KEY REFERENCES style_rules(id) ON DELETE CASCADE,
  template TEXT NOT NULL
) STRICT;
