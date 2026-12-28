-- What the author decided, newest last, so that the latest decision can be undone. `changes` lists
-- [rule, revision before, revision after], where 0 means the decision created the rule. No text is
-- copied here: a deleted rule leaves nothing behind.
CREATE TABLE rule_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL REFERENCES style_profiles(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK(action IN ('confirm','edit','adopt','disable','reopen','merge','reject')),
  changes TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(changes)),
  -- For a rejected proposal, the template and the evidence it had at that time.
  template TEXT,
  support INTEGER,
  compared INTEGER CHECK(compared IN (0,1)),
  undone INTEGER NOT NULL DEFAULT 0 CHECK(undone IN (0,1)),
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX reviews_profile ON rule_reviews(profile_id,id);
