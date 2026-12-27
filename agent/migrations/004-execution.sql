CREATE TABLE execution_grants (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, owner TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE, policy_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  disabled_at INTEGER
) STRICT;
CREATE INDEX grant_by_scope ON execution_grants(scope,expires_at);
CREATE TABLE local_executions (
  run_id TEXT PRIMARY KEY REFERENCES runs(id),
  grant_id TEXT NOT NULL REFERENCES execution_grants(id),
  target_digest TEXT NOT NULL,
  plan TEXT NOT NULL CHECK(json_valid(plan)),
  program_version TEXT, process_id INTEGER,
  exit_code INTEGER, exit_signal TEXT, outcome TEXT,
  stats TEXT CHECK(stats IS NULL OR json_valid(stats)),
  fixture INTEGER NOT NULL DEFAULT 0 CHECK(fixture IN (0,1))
) STRICT;
CREATE INDEX local_by_grant ON local_executions(grant_id);
CREATE TABLE execution_probes (
  id TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES execution_grants(id),
  resource TEXT NOT NULL, digest TEXT NOT NULL, verified_at INTEGER NOT NULL,
  stage TEXT NOT NULL, details TEXT NOT NULL CHECK(json_valid(details))
) STRICT;
CREATE INDEX probe_by_grant ON execution_probes(grant_id,resource,verified_at);
