CREATE TABLE hosted_projects (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, owner TEXT NOT NULL, source TEXT NOT NULL, instance TEXT NOT NULL,
  generation TEXT NOT NULL, project_id TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL,
  raw_digest TEXT NOT NULL, migration TEXT NOT NULL CHECK(json_valid(migration)), proof TEXT NOT NULL, request_id TEXT NOT NULL,
  created_at INTEGER NOT NULL, changed_at INTEGER NOT NULL, export_digest TEXT, UNIQUE(scope,request_id)
) STRICT;
CREATE UNIQUE INDEX hosted_single_master ON hosted_projects(scope) WHERE status IN ('prepared','active','draining');
CREATE INDEX hosted_by_owner ON hosted_projects(owner,source,instance,status);
CREATE TABLE hosted_revisions (
  host_id TEXT NOT NULL REFERENCES hosted_projects(id), revision INTEGER NOT NULL, digest TEXT NOT NULL,
  value TEXT NOT NULL CHECK(json_valid(value)), reason TEXT NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL,
  request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(host_id,revision), UNIQUE(host_id,request_id)
) STRICT;
CREATE TRIGGER host_rev_locked BEFORE UPDATE ON hosted_revisions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_REVISION'); END;
CREATE TRIGGER host_rev_kept BEFORE DELETE ON hosted_revisions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_REVISION'); END;
CREATE TABLE project_journal (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, scope TEXT NOT NULL, kind TEXT NOT NULL,
  ref TEXT NOT NULL, actor TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), at INTEGER NOT NULL
) STRICT;
CREATE INDEX journal_events ON project_journal(scope,seq);


CREATE TABLE capacity_policies (
  owner TEXT NOT NULL, scope TEXT NOT NULL, revision INTEGER NOT NULL, rules TEXT NOT NULL CHECK(json_valid(rules)),
  changed_at INTEGER NOT NULL, PRIMARY KEY(owner,scope,revision)
) STRICT;
CREATE TABLE quota_samples (
  quota TEXT NOT NULL, owner TEXT NOT NULL, revision INTEGER NOT NULL, provider TEXT NOT NULL, alias TEXT NOT NULL,
  parallel INTEGER NOT NULL, reserved INTEGER NOT NULL, remaining INTEGER, used INTEGER,
  kind TEXT NOT NULL, origin TEXT NOT NULL, observed_at INTEGER NOT NULL, resets INTEGER,
  known_until INTEGER, watermark INTEGER NOT NULL, locked INTEGER NOT NULL, PRIMARY KEY(quota,revision)
) STRICT;
CREATE INDEX quota_pools ON quota_samples(owner,quota,revision DESC);
CREATE TABLE capacity_holds (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, scope TEXT NOT NULL, quota TEXT NOT NULL, node TEXT NOT NULL,
  model TEXT NOT NULL, member TEXT NOT NULL, role TEXT NOT NULL, task TEXT NOT NULL, kind TEXT NOT NULL,
  meeting TEXT NOT NULL, work TEXT NOT NULL, simulated INTEGER NOT NULL, state TEXT NOT NULL, difficulty TEXT NOT NULL,
  requested_at INTEGER NOT NULL, day TEXT NOT NULL, seconds INTEGER NOT NULL, tokens INTEGER, cents INTEGER,
  proof TEXT NOT NULL CHECK(json_valid(proof)), fingerprint TEXT NOT NULL, ended_at INTEGER,
  spent_ms INTEGER, actual_tokens INTEGER, actual_cents INTEGER, outcome TEXT, settle_seq INTEGER UNIQUE
) STRICT;
CREATE INDEX hold_account ON capacity_holds(quota,state,settle_seq);
CREATE INDEX hold_project ON capacity_holds(owner,scope,day,state);
CREATE INDEX hold_work ON capacity_holds(work);
CREATE TABLE quota_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, quota TEXT NOT NULL, ref TEXT NOT NULL, kind TEXT NOT NULL,
  detail TEXT NOT NULL CHECK(json_valid(detail)), at INTEGER NOT NULL
) STRICT;
CREATE INDEX quota_recent ON quota_events(quota,seq);


CREATE TABLE coordinator_leases (
 scope TEXT PRIMARY KEY, epoch INTEGER NOT NULL, holder TEXT NOT NULL, team_revision INTEGER NOT NULL,
 session_id TEXT NOT NULL, boot TEXT NOT NULL, line TEXT NOT NULL, state TEXT NOT NULL, expires INTEGER NOT NULL,
 heartbeat INTEGER NOT NULL, failures INTEGER NOT NULL, cooldown INTEGER NOT NULL, note TEXT NOT NULL
) STRICT;
CREATE TABLE coordinator_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, epoch INTEGER NOT NULL, holder TEXT NOT NULL,
 session_id TEXT NOT NULL, line TEXT NOT NULL, state TEXT NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL,
 context TEXT NOT NULL CHECK(json_valid(context))
) STRICT;
CREATE INDEX coordinator_log ON coordinator_events(scope,seq);


CREATE TABLE project_cycles (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, host_id TEXT NOT NULL REFERENCES hosted_projects(id),
  version INTEGER NOT NULL, plan_revision INTEGER NOT NULL, state TEXT NOT NULL, phase INTEGER NOT NULL,
  data TEXT NOT NULL CHECK(json_valid(data)), digest TEXT NOT NULL, created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, request_id TEXT NOT NULL, request_hash TEXT NOT NULL, UNIQUE(scope,request_id)
) STRICT;
CREATE UNIQUE INDEX active_project_cycle ON project_cycles(scope) WHERE state NOT IN ('signed','stopped','takeover');
CREATE TABLE cycle_plans (
  cycle_id TEXT NOT NULL REFERENCES project_cycles(id), revision INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
  digest TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(cycle_id,revision)
) STRICT;
CREATE TABLE cycle_attempts (
  id TEXT PRIMARY KEY, cycle_id TEXT NOT NULL REFERENCES project_cycles(id), task_id TEXT NOT NULL, run_id TEXT NOT NULL UNIQUE REFERENCES runs(id),
  round INTEGER NOT NULL, phase INTEGER NOT NULL, revision INTEGER NOT NULL, status TEXT NOT NULL,
  score INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)), digest TEXT NOT NULL, at INTEGER NOT NULL,
  UNIQUE(cycle_id,task_id,round)
) STRICT;
CREATE TABLE cycle_gates (
  id TEXT PRIMARY KEY, cycle_id TEXT NOT NULL REFERENCES project_cycles(id), phase INTEGER NOT NULL,
  revision INTEGER NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL, report TEXT NOT NULL CHECK(json_valid(report)),
  digest TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE INDEX cycle_activity ON project_cycles(scope,updated_at);
CREATE INDEX cycle_recent ON cycle_gates(cycle_id,at);
CREATE TRIGGER cycle_plans_locked BEFORE UPDATE ON cycle_plans BEGIN SELECT RAISE(ABORT,'IMMUTABLE_PLAN'); END;
CREATE TRIGGER cycle_attempts_locked BEFORE UPDATE ON cycle_attempts BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ATTEMPT'); END;
CREATE TRIGGER cycle_gates_locked BEFORE UPDATE ON cycle_gates BEGIN SELECT RAISE(ABORT,'IMMUTABLE_REPORT'); END;


CREATE TABLE api_observation_grants (
  scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, team_revision INTEGER NOT NULL, at INTEGER NOT NULL, expires INTEGER NOT NULL,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), rules TEXT NOT NULL CHECK(json_valid(rules)), digest TEXT NOT NULL
) STRICT;
CREATE TABLE api_observations (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, request_id TEXT NOT NULL, proof TEXT NOT NULL, revision INTEGER NOT NULL, author TEXT NOT NULL,
  at INTEGER NOT NULL, report TEXT NOT NULL CHECK(json_valid(report)), digest TEXT NOT NULL, UNIQUE(scope,request_id)
) STRICT;
CREATE INDEX api_observations_index ON api_observations(scope,at);
CREATE TRIGGER api_observations_locked BEFORE UPDATE ON api_observations BEGIN SELECT RAISE(ABORT,'IMMUTABLE_REPORT'); END;
