-- Genre answers what an article is. A style is a set of articles the author chose.
-- `former` keeps the text used before this version, so old cards and references resolve after renames.
CREATE TABLE genres (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  former TEXT UNIQUE,
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
INSERT INTO genres(id,name) VALUES
  ('genre-essay','散文随笔'),('genre-tech','技术笔记'),('genre-lab','实验报告'),
  ('genre-diary','个人日记'),('genre-reading','读书笔记'),('genre-opinion','观点评论'),
  ('genre-paper','学术论文'),('genre-project','项目总结'),('genre-application','申请文书'),
  ('genre-letter','书信邮件');

-- Old names are carried over as they are. No mapping onto the names above is guessed.
INSERT INTO genres(id,name,former)
SELECT 'genre-' || lower(hex(randomblob(16))),name,name FROM (
  SELECT genre AS name FROM documents WHERE area<>'legacy'
  UNION SELECT genre FROM style_profiles
  UNION SELECT genre FROM style_preferences
  UNION SELECT json_extract(card,'$.genre') FROM writing_tasks
) WHERE name IS NOT NULL AND name NOT IN ('','待分类','未分类') ORDER BY name
ON CONFLICT(name) DO UPDATE SET former=excluded.former;

-- NULL means unclassified. documents.genre is no longer written for library articles.
ALTER TABLE documents ADD COLUMN genre_id TEXT REFERENCES genres(id);
ALTER TABLE documents ADD COLUMN genre_basis TEXT CHECK(genre_basis IN ('user','legacy','task'));
ALTER TABLE documents ADD COLUMN genre_set TEXT;
UPDATE documents SET genre_id=(SELECT id FROM genres WHERE former=documents.genre),
  genre_basis=CASE area WHEN 'library' THEN 'legacy' ELSE 'task' END
WHERE area<>'legacy' AND genre IN (SELECT former FROM genres);
CREATE INDEX documents_genre ON documents(genre_id);

-- A preference can only have been saved with a profile, but keep the rule explicit.
INSERT OR IGNORE INTO style_profiles
SELECT lower(hex(randomblob(16))),language,genre FROM style_preferences
WHERE genre IN ('待分类','未分类') GROUP BY language,genre;

CREATE TABLE profiles_next (
  id TEXT PRIMARY KEY,
  language TEXT NOT NULL,
  name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  former TEXT,
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(language,name),
  UNIQUE(language,former)
) STRICT;
INSERT INTO profiles_next(id,language,name,former) SELECT id,language,genre,genre FROM style_profiles ORDER BY rowid;

CREATE TABLE style_memberships (
  profile_id TEXT NOT NULL REFERENCES style_profiles(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  added TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(profile_id,document_id)
) STRICT;
CREATE INDEX memberships_document ON style_memberships(document_id);
-- Own articles that are switched off for now stay members, so enabling them restores the old set.
INSERT INTO style_memberships(profile_id,document_id)
SELECT profile_id,document_id FROM style_profile_sources
UNION SELECT profile_id,document_id FROM style_omissions
UNION SELECT p.id,d.id FROM documents d JOIN style_profiles p ON p.language=d.language AND p.genre=d.genre
  WHERE d.area='library' AND d.origin='original';

CREATE TABLE preferences_next (
  language TEXT NOT NULL,
  genre_id TEXT REFERENCES genres(id),
  profile_id TEXT REFERENCES style_profiles(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  revision INTEGER NOT NULL,
  advice TEXT NOT NULL,
  reason TEXT NOT NULL,
  active INTEGER NOT NULL CHECK(active IN (0,1)),
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK(genre_id IS NULL OR profile_id IS NULL)
) STRICT;
-- "待分类" was never a genre. Its preferences stay with the old profile instead of becoming global.
INSERT INTO preferences_next
SELECT f.language,(SELECT id FROM genres WHERE former=f.genre),
  CASE WHEN f.genre IN ('待分类','未分类')
    THEN (SELECT id FROM style_profiles p WHERE p.language=f.language AND p.genre=f.genre) END,
  f.topic,f.revision,f.advice,f.reason,f.active,f.created
FROM style_preferences f ORDER BY f.rowid;

-- Runs with foreign keys off (see migrate), otherwise dropping the parent would cascade into rules.
DROP TABLE style_profile_sources;
DROP TABLE style_preferences;
DROP TABLE style_profiles;
ALTER TABLE profiles_next RENAME TO style_profiles;
ALTER TABLE preferences_next RENAME TO style_preferences;
CREATE UNIQUE INDEX preference_versions
  ON style_preferences(language,ifnull(genre_id,''),ifnull(profile_id,''),topic,revision);
CREATE TRIGGER initial_rule AFTER INSERT ON style_profiles WHEN NEW.language='zh-CN'
BEGIN
  INSERT INTO style_rules VALUES(NEW.id,NEW.id,'question');
  INSERT INTO style_rule_versions(rule_id,revision,topic,statement,advice,status)
  VALUES(NEW.id,1,'开头','首句含问号','考虑用问题开篇','candidate');
END;

-- JSON [scope,target]. NULL is an event confirmed before scopes existed.
ALTER TABLE edit_events ADD COLUMN preference_scope TEXT CHECK(json_valid(preference_scope));
