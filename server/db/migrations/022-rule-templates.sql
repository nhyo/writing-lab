-- Rules that this machine judges article by article. `bound` is the value that separated the author
-- from the model drafts when the rule was adopted, so later drafts do not change its evidence.
CREATE TABLE rule_templates (
  rule_id TEXT PRIMARY KEY REFERENCES style_rules(id) ON DELETE CASCADE,
  template TEXT NOT NULL,
  bound REAL NOT NULL
) STRICT;
