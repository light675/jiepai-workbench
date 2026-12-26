CREATE TABLE activity (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, scope TEXT NOT NULL, kind TEXT NOT NULL,
  entity TEXT NOT NULL, at INTEGER NOT NULL, detail TEXT NOT NULL CHECK(json_valid(detail))
) STRICT;
CREATE INDEX activity_scope ON activity(scope,seq);
CREATE TRIGGER activity_update BEFORE UPDATE ON activity BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ACTIVITY'); END;
CREATE TRIGGER activity_delete BEFORE DELETE ON activity BEGIN SELECT RAISE(ABORT,'IMMUTABLE_ACTIVITY'); END;

CREATE TABLE planning_context (
  scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, graph TEXT NOT NULL CHECK(json_valid(graph)),
  serial INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE work_orders (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, binding_id TEXT NOT NULL REFERENCES bindings(id), task_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL REFERENCES snapshots(id), request_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
  method TEXT NOT NULL, role TEXT NOT NULL, member TEXT, origin TEXT NOT NULL, instructions TEXT NOT NULL CHECK(json_valid(instructions)),
  state TEXT NOT NULL, reason TEXT NOT NULL, rank INTEGER NOT NULL, held INTEGER NOT NULL DEFAULT 0, team_revision INTEGER NOT NULL,
  run_id TEXT UNIQUE REFERENCES runs(id), lease TEXT, lease_until INTEGER, claimed_at INTEGER, created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, version INTEGER NOT NULL, UNIQUE(scope,request_id)
) STRICT;
CREATE INDEX queue_scope ON work_orders(scope,state,rank);
CREATE UNIQUE INDEX single_open_order ON work_orders(scope,task_id) WHERE state IN
  ('proposed','queued','assigned','claimable','running','held','waiting','blocked','decision','paused','interrupted','handover','review');
CREATE TABLE write_claims (
  order_id TEXT NOT NULL REFERENCES work_orders(id), scope TEXT NOT NULL, resource TEXT NOT NULL, lease TEXT NOT NULL, expires_at INTEGER NOT NULL,
  PRIMARY KEY(order_id,resource)
) STRICT;
CREATE INDEX write_claim_by_scope ON write_claims(scope,resource);
CREATE TABLE task_directives (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, task_id TEXT NOT NULL, revision INTEGER NOT NULL,
  kind TEXT NOT NULL, actor TEXT NOT NULL, source TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL, resolved_by TEXT, reason TEXT, at INTEGER NOT NULL, UNIQUE(scope,task_id,revision)
) STRICT;
CREATE INDEX directives_scope ON task_directives(scope,task_id,status);
CREATE TABLE stale_runs (
  run_id TEXT PRIMARY KEY REFERENCES runs(id), scope TEXT NOT NULL, cause TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;

CREATE TABLE conversation_topics (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, label TEXT NOT NULL, kind TEXT NOT NULL,
  audience TEXT NOT NULL CHECK(json_valid(audience)), archived_at INTEGER, created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX topics_scope ON conversation_topics(scope);
CREATE TABLE message_links (
  message_id TEXT PRIMARY KEY REFERENCES messages(id), ref TEXT, mentions TEXT NOT NULL CHECK(json_valid(mentions)),
  attachments TEXT NOT NULL CHECK(json_valid(attachments)), files TEXT NOT NULL CHECK(json_valid(files)),
  purpose TEXT NOT NULL, revision INTEGER, visibility TEXT NOT NULL
) STRICT;
CREATE TABLE attachments (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, channel TEXT NOT NULL, name TEXT NOT NULL,
  mime TEXT NOT NULL, size INTEGER NOT NULL, digest TEXT NOT NULL, payload BLOB NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE TABLE bulletins (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, code TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL,
  affected TEXT NOT NULL CHECK(json_valid(affected)), supersedes TEXT REFERENCES bulletins(id), published_by TEXT NOT NULL,
  at INTEGER NOT NULL, UNIQUE(scope,code,revision)
) STRICT;
CREATE TABLE conferences (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, topic TEXT NOT NULL, chair TEXT NOT NULL, secretary TEXT NOT NULL,
  members TEXT NOT NULL CHECK(json_valid(members)), rounds INTEGER NOT NULL, budget INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
  turn INTEGER NOT NULL, state TEXT NOT NULL, task_id TEXT NOT NULL, summary TEXT CHECK(summary IS NULL OR json_valid(summary)),
  decision TEXT, created_by TEXT NOT NULL, at INTEGER NOT NULL, updated_at INTEGER NOT NULL, version INTEGER NOT NULL,
  locked_at INTEGER, team_revision INTEGER NOT NULL, closed_by TEXT, basis INTEGER NOT NULL, draft_id TEXT
) STRICT;
CREATE INDEX conference_scope ON conferences(scope,updated_at);
CREATE TABLE statements (
  id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL REFERENCES conferences(id), turn INTEGER NOT NULL,
  speaker TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, cost INTEGER NOT NULL, origin TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX one_first_opinion ON statements(meeting_id,speaker) WHERE turn=1 AND kind='opinion';
CREATE TABLE conversation_calls (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL, state TEXT NOT NULL, reason TEXT,
  channel TEXT NOT NULL, speaker TEXT NOT NULL, model TEXT NOT NULL, context_hash TEXT NOT NULL, source TEXT NOT NULL,
  reserved INTEGER NOT NULL, result_id TEXT, at INTEGER NOT NULL, ended_at INTEGER, usage TEXT,
  provenance TEXT NOT NULL CHECK(json_valid(provenance)),process_id INTEGER, UNIQUE(scope,request_id)
) STRICT;
CREATE UNIQUE INDEX single_meeting_speaker ON conversation_calls(scope,channel,speaker) WHERE state IN ('running','stopping','interrupted');
CREATE TABLE seat_grants (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, owner TEXT NOT NULL, source TEXT NOT NULL,
  member TEXT NOT NULL, revision INTEGER NOT NULL, key_hash TEXT NOT NULL UNIQUE, deadline INTEGER NOT NULL, revoked_at INTEGER, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE run_contexts (
  run_id TEXT PRIMARY KEY REFERENCES runs(id), scope TEXT NOT NULL, version INTEGER NOT NULL,
  input TEXT NOT NULL CHECK(json_valid(input)), digest TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE TRIGGER context_update BEFORE UPDATE ON run_contexts BEGIN SELECT RAISE(ABORT,'IMMUTABLE_CONTEXT'); END;
CREATE TRIGGER context_delete BEFORE DELETE ON run_contexts BEGIN SELECT RAISE(ABORT,'IMMUTABLE_CONTEXT'); END;
CREATE TABLE project_guards (
  owner TEXT NOT NULL, source TEXT NOT NULL, mode TEXT NOT NULL, changed_at INTEGER NOT NULL, PRIMARY KEY(owner,source)
) STRICT;
CREATE INDEX applied_snapshot ON runs(binding_id,created_at);
CREATE INDEX scopes_by_source ON bindings(owner,source,instance,generation,project_id);
