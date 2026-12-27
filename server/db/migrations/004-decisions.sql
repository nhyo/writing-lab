CREATE TABLE style_rules (
 id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES style_profiles ON DELETE CASCADE,
 method TEXT NOT NULL CHECK(method IN ('question','manual'))
) STRICT;
CREATE TABLE style_rule_versions (
 rule_id TEXT NOT NULL REFERENCES style_rules ON DELETE CASCADE,
 revision INTEGER NOT NULL, topic TEXT NOT NULL, statement TEXT NOT NULL, advice TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('candidate','confirmed','disabled')),
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(rule_id,revision)
) STRICT;
CREATE TRIGGER initial_rule AFTER INSERT ON style_profiles WHEN NEW.language='zh-CN'
BEGIN
 INSERT INTO style_rules VALUES(NEW.id,NEW.id,'question');
 INSERT INTO style_rule_versions(rule_id,revision,topic,statement,advice,status)
 VALUES(NEW.id,1,'开头','首句含问号','考虑用问题开篇','candidate');
END;
INSERT INTO style_rules SELECT id,id,'question' FROM style_profiles WHERE language='zh-CN';
INSERT INTO style_rule_versions(rule_id,revision,topic,statement,advice,status)
 SELECT id,1,'开头','首句含问号','考虑用问题开篇','candidate' FROM style_rules;

CREATE TABLE style_rule_evidence (
 rule_id TEXT NOT NULL, revision INTEGER NOT NULL,
 job_id TEXT NOT NULL REFERENCES style_observations ON DELETE CASCADE,
 segment TEXT NOT NULL REFERENCES document_segments ON DELETE CASCADE,
 verdict TEXT NOT NULL CHECK(verdict IN ('support','counter','unknown')),
 reason TEXT NOT NULL, PRIMARY KEY(rule_id,revision,segment),
 FOREIGN KEY(rule_id,revision) REFERENCES style_rule_versions ON DELETE CASCADE
) STRICT;
CREATE INDEX evidence_job ON style_rule_evidence(job_id);
CREATE TABLE style_preferences (
 language TEXT NOT NULL, genre TEXT NOT NULL, topic TEXT NOT NULL, revision INTEGER NOT NULL,
 advice TEXT NOT NULL, reason TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)),
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(language,genre,topic,revision)
) STRICT;
