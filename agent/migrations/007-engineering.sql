CREATE TABLE engineering_grants (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, proof TEXT NOT NULL UNIQUE,
  deadline INTEGER NOT NULL, revoked INTEGER, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE engineering_sources (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, source_key TEXT NOT NULL, identity TEXT NOT NULL,
  label TEXT NOT NULL, kind TEXT NOT NULL, is_primary INTEGER NOT NULL, initial TEXT NOT NULL CHECK(json_valid(initial)),
  created_at INTEGER NOT NULL, UNIQUE(scope,identity)
) STRICT;
CREATE UNIQUE INDEX primary_workspace ON engineering_sources(scope) WHERE is_primary=1;
CREATE TABLE changesets (
  id TEXT PRIMARY KEY REFERENCES runs(id), scope TEXT NOT NULL, source_id TEXT NOT NULL REFERENCES engineering_sources(id),
  member TEXT NOT NULL, origin TEXT NOT NULL, state TEXT NOT NULL, branch TEXT, base TEXT NOT NULL CHECK(json_valid(base)),
  paths TEXT NOT NULL CHECK(json_valid(paths)), parent TEXT REFERENCES changesets(id), sealed TEXT CHECK(json_valid(sealed)),
  reason TEXT NOT NULL, version INTEGER NOT NULL, created_at INTEGER NOT NULL, changed_at INTEGER NOT NULL,
  closed_at INTEGER, reclaimed_at INTEGER
) STRICT;
CREATE INDEX changeset_scope ON changesets(scope,source_id,state);
CREATE TABLE engineering_locks (
  location TEXT PRIMARY KEY, change_id TEXT NOT NULL REFERENCES changesets(id), name TEXT NOT NULL, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE assurance (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, change_id TEXT NOT NULL REFERENCES changesets(id),
  kind TEXT NOT NULL, actor TEXT NOT NULL, seat TEXT, team_revision INTEGER NOT NULL, candidate TEXT NOT NULL,
  decision TEXT NOT NULL, criterion TEXT, payload TEXT NOT NULL CHECK(json_valid(payload)), digest TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE INDEX audit_change ON assurance(change_id,kind,criterion);
CREATE TRIGGER assurance_locked BEFORE UPDATE ON assurance BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ASSURANCE'); END;
CREATE TRIGGER assurance_kept BEFORE DELETE ON assurance BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ASSURANCE'); END;
CREATE TABLE repair_requests (
  id TEXT PRIMARY KEY, change_id TEXT NOT NULL UNIQUE REFERENCES changesets(id), scope TEXT NOT NULL,
  task_id TEXT NOT NULL, details TEXT NOT NULL CHECK(json_valid(details)), created_at INTEGER NOT NULL,
  successor TEXT UNIQUE REFERENCES changesets(id)
) STRICT;
CREATE TABLE delivery_intents (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, source_id TEXT NOT NULL,
  change_id TEXT NOT NULL REFERENCES changesets(id), action TEXT NOT NULL, previous TEXT, receipt TEXT CHECK(json_valid(receipt)),
  status TEXT NOT NULL, plan TEXT NOT NULL CHECK(json_valid(plan)), reason TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(scope,request_id)
) STRICT;
CREATE UNIQUE INDEX open_delivery ON delivery_intents(source_id) WHERE status IN ('pending','uncertain');
CREATE TABLE stable_versions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE REFERENCES delivery_intents(id),
  scope TEXT NOT NULL, source_id TEXT NOT NULL REFERENCES engineering_sources(id), change_id TEXT NOT NULL REFERENCES changesets(id),
  operation TEXT NOT NULL, parent TEXT, revision TEXT, manifest TEXT NOT NULL CHECK(json_valid(manifest)),
  digest TEXT NOT NULL, evidence TEXT NOT NULL CHECK(json_valid(evidence)), at INTEGER NOT NULL
) STRICT;
CREATE INDEX stable_source ON stable_versions(scope,source_id,seq);
CREATE TRIGGER stable_locked BEFORE UPDATE ON stable_versions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_STABLE'); END;
CREATE TRIGGER stable_kept BEFORE DELETE ON stable_versions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_STABLE'); END;
CREATE TABLE restore_actions (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, stable_id TEXT NOT NULL REFERENCES stable_versions(id),
  run_id TEXT NOT NULL REFERENCES runs(id), apply_id TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
  recorded_at INTEGER, detail TEXT, UNIQUE(stable_id,apply_id)
) STRICT;
CREATE TABLE external_reviews (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, change_id TEXT NOT NULL REFERENCES changesets(id),
  digest TEXT NOT NULL, state TEXT NOT NULL, reporter TEXT NOT NULL, result TEXT CHECK(json_valid(result)),
  created_at INTEGER NOT NULL, finished_at INTEGER
) STRICT;
