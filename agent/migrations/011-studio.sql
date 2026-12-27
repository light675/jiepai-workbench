-- Private to a workspace identity. Changes are applied by event ID and project revision.
CREATE TABLE global_team_libraries (id TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision>0), data TEXT NOT NULL CHECK(json_valid(data)), digest TEXT NOT NULL, saved_at INTEGER NOT NULL) STRICT;
CREATE TABLE global_team_links (scope TEXT PRIMARY KEY, library TEXT NOT NULL, team TEXT NOT NULL, revision INTEGER NOT NULL, applied_at INTEGER NOT NULL) STRICT;
CREATE TABLE studio_projects (
  scope TEXT PRIMARY KEY, owner TEXT NOT NULL, source TEXT NOT NULL,
  identity TEXT NOT NULL CHECK(json_valid(identity)), project_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0), digest TEXT NOT NULL,
  project TEXT NOT NULL CHECK(json_valid(project)), github INTEGER NOT NULL DEFAULT 0,
  repo TEXT NOT NULL DEFAULT '', sync_error TEXT NOT NULL DEFAULT '',
  notify INTEGER NOT NULL DEFAULT 0, period INTEGER NOT NULL DEFAULT 60,
  last_report INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL
) STRICT;

CREATE TABLE studio_windows (
  scope TEXT NOT NULL REFERENCES studio_projects(scope), id TEXT NOT NULL, host TEXT NOT NULL,
  task_id TEXT NOT NULL, digest TEXT NOT NULL, at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('waiting','running','passed','failed','expired')),
  claim TEXT NOT NULL DEFAULT '', claimed_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(scope,id)
) STRICT;
CREATE INDEX studio_windows_waiting ON studio_windows(scope,state,at);
CREATE TABLE studio_updates (
  scope TEXT NOT NULL REFERENCES studio_projects(scope), id TEXT NOT NULL,
  change TEXT NOT NULL CHECK(json_valid(change)), PRIMARY KEY(scope,id)
) STRICT;
CREATE TABLE studio_events (
  seq INTEGER PRIMARY KEY, scope TEXT NOT NULL REFERENCES studio_projects(scope),
  id TEXT NOT NULL, kind TEXT NOT NULL, task_id TEXT NOT NULL,
  author TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(scope,id)
) STRICT;
CREATE INDEX studio_latest ON studio_events(scope,seq);
CREATE TABLE studio_versions (
  seq INTEGER PRIMARY KEY, scope TEXT NOT NULL REFERENCES studio_projects(scope),
  id TEXT NOT NULL, phase TEXT NOT NULL, title TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)), digest TEXT NOT NULL,
  published TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, UNIQUE(scope,id)
) STRICT;
CREATE TABLE studio_reports (
  seq INTEGER PRIMARY KEY, scope TEXT NOT NULL REFERENCES studio_projects(scope),
  kind TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)), at INTEGER NOT NULL
) STRICT;
CREATE INDEX studio_reports_recent ON studio_reports(scope,seq);
CREATE TABLE studio_notes (
  scope TEXT NOT NULL REFERENCES studio_projects(scope), id TEXT NOT NULL,
  name TEXT NOT NULL, content TEXT NOT NULL, digest TEXT NOT NULL, kind TEXT NOT NULL,
  at INTEGER NOT NULL, PRIMARY KEY(scope,id)
) STRICT;
