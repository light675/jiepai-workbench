CREATE TABLE team_versions (
  scope TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  digest TEXT NOT NULL CHECK(length(digest)=64),
  action TEXT NOT NULL, saved_at INTEGER NOT NULL,
  PRIMARY KEY(scope,revision)
) STRICT;
CREATE TRIGGER team_version_update BEFORE UPDATE ON team_versions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_TEAM'); END;
CREATE TRIGGER team_version_delete BEFORE DELETE ON team_versions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_TEAM'); END;
CREATE TABLE team_identities (
  id TEXT NOT NULL, scope TEXT NOT NULL, session_id TEXT NOT NULL UNIQUE,
  first_revision INTEGER NOT NULL, archived_at INTEGER,
  PRIMARY KEY(scope,id),
  FOREIGN KEY(scope,first_revision) REFERENCES team_versions(scope,revision)
) STRICT;
CREATE TABLE quota_groups (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, provider TEXT NOT NULL, account TEXT NOT NULL,
  used INTEGER, remaining INTEGER, reset_at INTEGER, sampled_at INTEGER,
  quality TEXT NOT NULL DEFAULT 'unknown' CHECK(quality IN ('unknown','estimate','exact')),
  source TEXT NOT NULL DEFAULT '未采样',
  UNIQUE(owner,provider,account)
) STRICT;
CREATE TABLE team_assignments (
  run_id TEXT PRIMARY KEY REFERENCES runs(id), scope TEXT NOT NULL, revision INTEGER NOT NULL,
  member TEXT NOT NULL, FOREIGN KEY(scope,revision) REFERENCES team_versions(scope,revision),
  FOREIGN KEY(scope,member) REFERENCES team_identities(scope,id)
) STRICT;
CREATE INDEX team_busy ON team_assignments(scope,member);
