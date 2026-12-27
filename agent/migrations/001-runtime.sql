CREATE TABLE bindings (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  source TEXT NOT NULL,
  instance TEXT NOT NULL,
  generation TEXT NOT NULL,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind='tasks'),
  task_id TEXT NOT NULL,
  baseline TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  retired_at INTEGER,
  UNIQUE(owner,source,instance,generation,project_id,kind,task_id)
) STRICT;
CREATE INDEX binding_scope ON bindings(owner,source,instance,project_id);
CREATE TABLE snapshots (
  id TEXT PRIMARY KEY,
  binding_id TEXT NOT NULL REFERENCES bindings(id),
  revision INTEGER NOT NULL CHECK(revision>0),
  digest TEXT NOT NULL CHECK(length(digest)=64),
  input TEXT NOT NULL CHECK(json_valid(input)),
  author TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(binding_id,revision), UNIQUE(id,binding_id)
) STRICT;
CREATE TRIGGER snapshot_update BEFORE UPDATE ON snapshots BEGIN SELECT RAISE(ABORT,'IMMUTABLE_SNAPSHOT'); END;
CREATE TRIGGER snapshot_delete BEFORE DELETE ON snapshots BEGIN SELECT RAISE(ABORT,'IMMUTABLE_SNAPSHOT'); END;
CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  binding_id TEXT NOT NULL REFERENCES bindings(id),
  snapshot_id TEXT NOT NULL,
  previous_id TEXT,
  owner TEXT NOT NULL,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  mode TEXT NOT NULL,
  executor TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','running','pausing','paused','stopping','cancelled','succeeded','failed','interrupted')),
  reason TEXT NOT NULL DEFAULT '',
  started_at INTEGER, finished_at INTEGER, created_at INTEGER NOT NULL,
  UNIQUE(owner,request_id), UNIQUE(id,binding_id),
  FOREIGN KEY(snapshot_id,binding_id) REFERENCES snapshots(id,binding_id),
  FOREIGN KEY(previous_id,binding_id) REFERENCES runs(id,binding_id)
) STRICT;
CREATE UNIQUE INDEX single_active_task ON runs(binding_id)
  WHERE status IN ('queued','running','pausing','paused','stopping','interrupted');
CREATE INDEX runs_created ON runs(owner,created_at);
CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  run_id TEXT NOT NULL REFERENCES runs(id),
  type TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)),
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX events_by_run ON events(run_id,seq);
CREATE TRIGGER event_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'IMMUTABLE_EVENT'); END;
CREATE TRIGGER event_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'IMMUTABLE_EVENT'); END;
CREATE TABLE reviews (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id),
  artifact_version TEXT NOT NULL, reviewer TEXT NOT NULL,
  decision TEXT NOT NULL CHECK(decision IN ('pending','accepted','rejected','needs_recheck')),
  reason TEXT NOT NULL, at INTEGER NOT NULL,
  UNIQUE(run_id,artifact_version)
) STRICT;
CREATE TABLE applications (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL UNIQUE REFERENCES reviews(id),
  action TEXT NOT NULL CHECK(action IN ('progress','complete')),
  status TEXT NOT NULL CHECK(status IN ('pending','applied','conflict','failed')),
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, ack_at INTEGER
) STRICT;
