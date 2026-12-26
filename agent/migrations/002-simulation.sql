CREATE TABLE simulation (
  run_id TEXT PRIMARY KEY REFERENCES runs(id),
  scenario TEXT NOT NULL CHECK(scenario IN ('success','failure','delay','expired')),
  member TEXT NOT NULL,
  remaining_ms INTEGER NOT NULL,
  due_at INTEGER NOT NULL
) STRICT;
CREATE TABLE artifacts (
  run_id TEXT NOT NULL REFERENCES runs(id),
  version TEXT NOT NULL, digest TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  author TEXT NOT NULL, simulated INTEGER NOT NULL CHECK(simulated IN (0,1)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(run_id,version)
) STRICT;
CREATE TRIGGER artifact_immutable BEFORE UPDATE ON artifacts BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ARTIFACT'); END;
ALTER TABLE applications ADD COLUMN attempted_at INTEGER;
ALTER TABLE applications ADD COLUMN settled_note TEXT NOT NULL DEFAULT '';
CREATE TABLE controls (
  scope TEXT PRIMARY KEY, mode TEXT NOT NULL CHECK(mode IN ('open','paused','stopped')),
  changed_at INTEGER NOT NULL, actor TEXT NOT NULL
) STRICT;
CREATE TABLE messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, scope TEXT NOT NULL,
  channel TEXT NOT NULL, speaker TEXT NOT NULL, body TEXT NOT NULL, task_id TEXT NOT NULL,
  impact INTEGER NOT NULL CHECK(impact IN (0,1)), created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX messages_channel ON messages(scope,channel,seq);
