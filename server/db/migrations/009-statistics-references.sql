CREATE TABLE writing_statistics (
 run_id TEXT NOT NULL, slot TEXT NOT NULL,
 job_id TEXT NOT NULL REFERENCES style_observations ON DELETE CASCADE,
 sample_count INTEGER NOT NULL CHECK(sample_count>=2),
 PRIMARY KEY(run_id,slot,job_id),
 FOREIGN KEY(run_id,slot) REFERENCES writing_sources(run_id,slot) ON DELETE CASCADE
) STRICT;
CREATE INDEX writing_by_observation ON writing_statistics(job_id);
