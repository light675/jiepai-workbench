-- V11 chat work is scoped to the existing project and generation. No credentials are stored.
CREATE TABLE crew_projects (
  scope TEXT PRIMARY KEY, owner TEXT NOT NULL, source TEXT NOT NULL,
  identity TEXT NOT NULL CHECK(json_valid(identity)),
  directive TEXT NOT NULL CHECK(directive IN ('discuss','step','continuous','review')),
  revision INTEGER NOT NULL, next_report INTEGER NOT NULL, updated INTEGER NOT NULL
) STRICT;
CREATE TABLE crew_members (
  scope TEXT NOT NULL, member TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('open','paused','stopped')),
  PRIMARY KEY(scope,member)
) STRICT;
CREATE TABLE crew_jobs (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL REFERENCES crew_projects(scope), root TEXT NOT NULL,
  parent TEXT, message TEXT NOT NULL, channel TEXT NOT NULL, member TEXT NOT NULL, task_id TEXT NOT NULL,
  depth INTEGER NOT NULL, fingerprint TEXT NOT NULL, directive TEXT NOT NULL, revision INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','running','waiting','paused','stopping','stopped','failed','interrupted','done')),
  reason TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', node TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL, started INTEGER, ended INTEGER, result TEXT, pid INTEGER,
  UNIQUE(scope,root,fingerprint)
) STRICT;
CREATE INDEX crew_schedule ON crew_jobs(state,created);
CREATE INDEX crew_activity ON crew_jobs(scope,member,created);
CREATE TABLE crew_memory (
  scope TEXT NOT NULL, member TEXT NOT NULL, channel TEXT NOT NULL,
  summary TEXT NOT NULL, through_seq INTEGER NOT NULL, updated INTEGER NOT NULL,
  PRIMARY KEY(scope,member,channel)
) STRICT;
CREATE TABLE crew_receipts (
  scope TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY(scope,id)
) STRICT;
