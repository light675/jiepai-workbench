CREATE TABLE node_invitations (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, source TEXT NOT NULL, scope TEXT NOT NULL, code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER, state TEXT NOT NULL CHECK(state IN ('waiting','locked','used','revoked'))
) STRICT;
CREATE INDEX invitation_owner ON node_invitations(owner,source,created_at);
CREATE TABLE devices (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, source TEXT NOT NULL, invited TEXT NOT NULL REFERENCES node_invitations(id),
  name TEXT NOT NULL, os TEXT NOT NULL, public_key TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('pending','paired','revoked')), revision INTEGER NOT NULL,
  epoch INTEGER NOT NULL DEFAULT 0, session TEXT, connected INTEGER, pulse INTEGER, offline INTEGER,
  created_at INTEGER NOT NULL, approved INTEGER, revoked INTEGER,
  capabilities TEXT NOT NULL CHECK(json_valid(capabilities)), digest TEXT NOT NULL,
  snapshot TEXT CHECK(snapshot IS NULL OR json_valid(snapshot)), rotation TEXT, rotation_at INTEGER
) STRICT;
CREATE INDEX devices_actor ON devices(owner,source,created_at);
CREATE TABLE device_keys (
  fingerprint TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES devices(id), revision INTEGER NOT NULL, at INTEGER NOT NULL, retired INTEGER
) STRICT;
CREATE TABLE node_access (
  scope TEXT NOT NULL, device TEXT NOT NULL REFERENCES devices(id), revision INTEGER NOT NULL, epoch INTEGER NOT NULL,
  policy TEXT NOT NULL CHECK(json_valid(policy)), digest TEXT NOT NULL, issued INTEGER NOT NULL, expires INTEGER NOT NULL, revoked INTEGER,
  PRIMARY KEY(scope,device,revision)
) STRICT;
CREATE TABLE node_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, source TEXT NOT NULL, scope TEXT,
  device TEXT, kind TEXT NOT NULL, actor TEXT NOT NULL, ts INTEGER NOT NULL, entry TEXT NOT NULL CHECK(json_valid(entry))
) STRICT;
CREATE INDEX node_audit_owner ON node_audit(owner,source,seq);
CREATE TRIGGER node_audit_immutable BEFORE UPDATE ON node_audit BEGIN SELECT RAISE(ABORT,'IMMUTABLE_EVENT'); END;
CREATE TRIGGER node_audit_kept BEFORE DELETE ON node_audit BEGIN SELECT RAISE(ABORT,'IMMUTABLE_EVENT'); END;


CREATE TABLE node_jobs (
  id TEXT PRIMARY KEY REFERENCES runs(id), scope TEXT NOT NULL, member TEXT NOT NULL, strategy TEXT NOT NULL,
  plan TEXT NOT NULL CHECK(json_valid(plan)), proof TEXT NOT NULL,
  device TEXT REFERENCES devices(id), epoch INTEGER, lease TEXT UNIQUE, stamp TEXT,
  step TEXT NOT NULL CHECK(step IN ('waiting','offered','committed','done')),
  terminate INTEGER NOT NULL DEFAULT 0, confirmed INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL DEFAULT 0,
  pid INTEGER, granted INTEGER, deadline INTEGER NOT NULL, changed INTEGER NOT NULL, outcome TEXT, receipt TEXT,
  report_hash TEXT, report_state TEXT
) STRICT;
CREATE INDEX node_jobs_scope ON node_jobs(scope,changed);
CREATE INDEX node_jobs_active ON node_jobs(device,step,scope);
CREATE TRIGGER node_jobs_identity BEFORE UPDATE OF id,scope,member,strategy,plan,proof ON node_jobs
  BEGIN SELECT RAISE(ABORT,'IMMUTABLE_JOB'); END;
CREATE TABLE node_job_events (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES node_jobs(id), seq INTEGER NOT NULL, digest TEXT NOT NULL,
  time INTEGER NOT NULL, UNIQUE(run_id,seq)
) STRICT;
CREATE TRIGGER node_job_event_immutable BEFORE UPDATE ON node_job_events BEGIN SELECT RAISE(ABORT,'IMMUTABLE_JOB_EVENT'); END;
CREATE TRIGGER node_job_event_kept BEFORE DELETE ON node_job_events BEGIN SELECT RAISE(ABORT,'IMMUTABLE_JOB_EVENT'); END;


CREATE TABLE terminal_tunnels (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, device TEXT NOT NULL REFERENCES devices(id), identity INTEGER NOT NULL,
  policy TEXT NOT NULL, epoch INTEGER NOT NULL, issued INTEGER NOT NULL, expires INTEGER NOT NULL,
  actor_session TEXT NOT NULL, reconnect INTEGER NOT NULL, state TEXT NOT NULL, ended INTEGER, reason TEXT NOT NULL,
  pid INTEGER, online INTEGER, attempts INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX terminal_single ON terminal_tunnels(device) WHERE ended IS NULL;
CREATE TABLE terminal_grants (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, tunnel TEXT NOT NULL REFERENCES terminal_tunnels(id), device TEXT NOT NULL,
  seat TEXT NOT NULL, member TEXT NOT NULL, account TEXT NOT NULL, file TEXT NOT NULL, action TEXT NOT NULL,
  request TEXT NOT NULL, requested INTEGER NOT NULL, expires INTEGER NOT NULL, decided INTEGER, state TEXT NOT NULL,
  result_digest TEXT, reason TEXT
) STRICT;
CREATE INDEX terminal_scope ON terminal_grants(scope,tunnel,state);
CREATE TABLE terminal_operations (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, device TEXT NOT NULL, tunnel TEXT NOT NULL REFERENCES terminal_tunnels(id),
  actor TEXT NOT NULL, task TEXT, purpose TEXT NOT NULL, file TEXT, started INTEGER NOT NULL, finished INTEGER,
  detail TEXT, state TEXT NOT NULL
) STRICT;
CREATE INDEX terminal_tasks ON terminal_operations(tunnel,state);
