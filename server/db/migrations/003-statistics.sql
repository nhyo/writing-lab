CREATE TABLE analysis_inputs (
  job_id TEXT PRIMARY KEY REFERENCES style_observations(job_id) ON DELETE CASCADE,
  definition TEXT NOT NULL, observations TEXT NOT NULL CHECK(json_valid(observations))
) STRICT;
