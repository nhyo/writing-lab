CREATE TABLE model_settings (
  user_id TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision > 0),
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  thinking TEXT NOT NULL CHECK(thinking IN ('enabled','disabled')),
  source TEXT NOT NULL CHECK(source IN ('none','environment','personal')),
  protected_key BLOB,
  CHECK ((source='personal') = (protected_key IS NOT NULL))
) STRICT;
