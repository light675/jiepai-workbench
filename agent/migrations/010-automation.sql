CREATE TABLE automation_policies (
  scope TEXT NOT NULL, revision INTEGER NOT NULL, owner TEXT NOT NULL, source TEXT NOT NULL,
  instance TEXT NOT NULL, generation TEXT NOT NULL, project_id TEXT NOT NULL, host_id TEXT NOT NULL REFERENCES hosted_projects(id),
  actor TEXT NOT NULL, updated INTEGER NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), expires INTEGER NOT NULL,
  policy TEXT NOT NULL CHECK(json_valid(policy)), digest TEXT NOT NULL, PRIMARY KEY(scope,revision)
) STRICT;
CREATE INDEX automation_by_owner ON automation_policies(owner,source,scope,revision DESC);
CREATE TABLE rules (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, host_id TEXT NOT NULL REFERENCES hosted_projects(id), revision INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('enabled','disabled','revoked','finished','invalid')), reason TEXT NOT NULL,
  cursor INTEGER NOT NULL, next_at INTEGER, truth INTEGER NOT NULL DEFAULT 0, edge_since INTEGER, generation INTEGER NOT NULL DEFAULT 0,
  issued INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, changed INTEGER NOT NULL, last_check INTEGER, last_issue INTEGER
) STRICT;
CREATE INDEX rules_project ON rules(scope,state,next_at);
CREATE TABLE rule_versions (
  rule_id TEXT NOT NULL REFERENCES rules(id), scope TEXT NOT NULL, revision INTEGER NOT NULL,
  author TEXT NOT NULL, seat TEXT, at INTEGER NOT NULL, request_id TEXT NOT NULL, request_hash TEXT NOT NULL,
  grant_revision INTEGER NOT NULL, team_revision INTEGER NOT NULL, action TEXT NOT NULL, state TEXT NOT NULL,
  spec TEXT NOT NULL CHECK(json_valid(spec)), proof TEXT NOT NULL, PRIMARY KEY(rule_id,revision), UNIQUE(scope,request_id)
) STRICT;
CREATE TABLE automation_signals (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, scope TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL,
  ref TEXT NOT NULL, depth INTEGER NOT NULL, at INTEGER NOT NULL, UNIQUE(scope,id)
) STRICT;
CREATE INDEX signals_project ON automation_signals(scope,kind,seq);
CREATE TABLE rule_fires (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, rule_id TEXT NOT NULL, revision INTEGER NOT NULL, slot TEXT NOT NULL,
  planned INTEGER NOT NULL, occurred INTEGER NOT NULL, source TEXT NOT NULL, depth INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','waiting','running','done','failed','unknown','skipped','merged','cancelled')),
  reason TEXT NOT NULL, action TEXT NOT NULL, started INTEGER, ended INTEGER, day TEXT, request_id TEXT NOT NULL UNIQUE,
  work TEXT, result TEXT CHECK(result IS NULL OR json_valid(result)), digest TEXT, changed INTEGER NOT NULL,
  FOREIGN KEY(rule_id,revision) REFERENCES rule_versions(rule_id,revision),
  UNIQUE(rule_id,slot)
) STRICT;
CREATE INDEX rule_fires_waiting ON rule_fires(state,planned,scope);
CREATE INDEX rule_fires_day ON rule_fires(scope,day,started);
CREATE INDEX rule_fires_work ON rule_fires(work);
CREATE TABLE automation_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, scope TEXT NOT NULL, rule_id TEXT, revision INTEGER, fire_id TEXT,
  actor TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data))
) STRICT;
CREATE INDEX auto_audit_recent ON automation_audit(scope,seq);
CREATE TABLE automation_backups (
  fire_id TEXT PRIMARY KEY REFERENCES rule_fires(id), scope TEXT NOT NULL, host_id TEXT NOT NULL,
  revision INTEGER NOT NULL, at INTEGER NOT NULL, digest TEXT NOT NULL, bytes INTEGER NOT NULL,
  workspace TEXT NOT NULL CHECK(json_valid(workspace))
) STRICT;
CREATE TRIGGER prevent_backup_update BEFORE UPDATE ON automation_backups BEGIN SELECT RAISE(ABORT,'SEALED_BACKUP'); END;
CREATE TRIGGER prevent_backup_delete BEFORE DELETE ON automation_backups BEGIN SELECT RAISE(ABORT,'SEALED_BACKUP'); END;
CREATE TRIGGER prevent_signal_update BEFORE UPDATE ON automation_signals BEGIN SELECT RAISE(ABORT,'IMMUTABLE_SIGNAL'); END;
CREATE TRIGGER prevent_signal_delete BEFORE DELETE ON automation_signals BEGIN SELECT RAISE(ABORT,'IMMUTABLE_SIGNAL'); END;
CREATE TRIGGER prevent_policy_update BEFORE UPDATE ON automation_policies BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RULE_POLICY'); END;
CREATE TRIGGER prevent_policy_delete BEFORE DELETE ON automation_policies BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RULE_POLICY'); END;
CREATE TRIGGER prevent_rule_update BEFORE UPDATE ON rule_versions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RULE'); END;
CREATE TRIGGER prevent_rule_delete BEFORE DELETE ON rule_versions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RULE'); END;
CREATE TRIGGER prevent_fire_update BEFORE UPDATE OF scope,rule_id,revision,id,slot,request_id,source,planned ON rule_fires
  BEGIN SELECT RAISE(ABORT,'IMMUTABLE_TRIGGER'); END;
CREATE TRIGGER sealed_fire BEFORE UPDATE ON rule_fires WHEN OLD.state IN ('done','failed','unknown','skipped','merged','cancelled')
  BEGIN SELECT RAISE(ABORT,'TERMINAL_TRIGGER'); END;
CREATE TRIGGER prevent_fire_delete BEFORE DELETE ON rule_fires BEGIN SELECT RAISE(ABORT,'IMMUTABLE_TRIGGER'); END;
CREATE TRIGGER prevent_audit_update BEFORE UPDATE ON automation_audit BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RULE_EVENT'); END;
CREATE TRIGGER prevent_audit_delete BEFORE DELETE ON automation_audit BEGIN SELECT RAISE(ABORT,'IMMUTABLE_RULE_EVENT'); END;


CREATE TABLE service_identity (
  single INTEGER PRIMARY KEY CHECK (single=1), fingerprint TEXT NOT NULL, changed INTEGER NOT NULL
) STRICT;
CREATE TABLE notice_connections (
  owner TEXT NOT NULL, source TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
  transport TEXT NOT NULL CHECK(transport IN ('simulation','oracle')), enabled INTEGER NOT NULL,
  spec TEXT NOT NULL CHECK(json_valid(spec)), digest TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY(id,revision), UNIQUE(owner,source,transport,revision)
) STRICT;
CREATE TABLE notice_targets (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, owner TEXT NOT NULL, source TEXT NOT NULL,
  instance TEXT NOT NULL, generation TEXT NOT NULL, project_id TEXT NOT NULL,
  revision INTEGER NOT NULL, channel TEXT NOT NULL, destination TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('test','project')), enabled INTEGER NOT NULL,
  next_progress INTEGER, next_daily INTEGER, changed INTEGER NOT NULL, UNIQUE(scope,channel,destination)
) STRICT;
CREATE INDEX targets_scope ON notice_targets(scope,enabled);
CREATE TABLE notice_routes (
  target TEXT NOT NULL REFERENCES notice_targets(id), revision INTEGER NOT NULL, scope TEXT NOT NULL,
  channel TEXT NOT NULL, connection_revision INTEGER NOT NULL, at INTEGER NOT NULL, expires INTEGER NOT NULL,
  spec TEXT NOT NULL CHECK(json_valid(spec)), digest TEXT NOT NULL,
  FOREIGN KEY(channel,connection_revision) REFERENCES notice_connections(id,revision),
  PRIMARY KEY(target,revision)
) STRICT;
CREATE TABLE notice_outbox (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, target TEXT NOT NULL, revision INTEGER NOT NULL,
  event_id TEXT NOT NULL, kind TEXT NOT NULL, created INTEGER NOT NULL, actor TEXT NOT NULL, seat TEXT, transport TEXT NOT NULL,
  purpose TEXT NOT NULL, delivery_key TEXT NOT NULL UNIQUE, original TEXT REFERENCES notice_outbox(id),
  envelope TEXT NOT NULL CHECK(json_valid(envelope)), digest TEXT NOT NULL, fingerprint TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','sending','retry','simulated','accepted','unknown','frozen','suppressed','failed')),
  reason TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER, sent_day TEXT,
  started INTEGER, changed INTEGER NOT NULL, receipt TEXT, observed INTEGER,
  FOREIGN KEY(scope,event_id) REFERENCES automation_signals(scope,id),
  FOREIGN KEY(target,revision) REFERENCES notice_routes(target,revision),
  UNIQUE(scope,event_id,target)
) STRICT;
CREATE INDEX notice_due ON notice_outbox(status,next_at,created);
CREATE INDEX notice_target ON notice_outbox(scope,target,created);
CREATE INDEX notice_day ON notice_outbox(target,sent_day);
CREATE TABLE notice_requests (
  id TEXT NOT NULL, scope TEXT NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL, digest TEXT NOT NULL,
  outbox TEXT NOT NULL REFERENCES notice_outbox(id), PRIMARY KEY(scope,id)
) STRICT;
CREATE TABLE notice_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, source TEXT NOT NULL,
  scope TEXT, target TEXT, outbox TEXT, at INTEGER NOT NULL, actor TEXT NOT NULL, operation TEXT NOT NULL,
  data TEXT NOT NULL CHECK(json_valid(data))
) STRICT;
CREATE INDEX notice_history ON notice_log(scope,seq);
-- The loopback receiver is a fixture with its own durable receipt ledger. It is never an Oracle acknowledgement.
CREATE TABLE notice_simulator (
  delivery_key TEXT PRIMARY KEY, digest TEXT NOT NULL, recipient TEXT NOT NULL, receipt TEXT NOT NULL UNIQUE,
  observed INTEGER NOT NULL, copies INTEGER NOT NULL
) STRICT;
CREATE TRIGGER notice_connection_locked BEFORE UPDATE ON notice_connections BEGIN SELECT RAISE(ABORT,'SEALED_CONNECTION'); END;
CREATE TRIGGER notice_connection_kept BEFORE DELETE ON notice_connections BEGIN SELECT RAISE(ABORT,'SEALED_CONNECTION'); END;
CREATE TRIGGER notice_route_locked BEFORE UPDATE ON notice_routes BEGIN SELECT RAISE(ABORT,'SEALED_ROUTE'); END;
CREATE TRIGGER notice_route_kept BEFORE DELETE ON notice_routes BEGIN SELECT RAISE(ABORT,'SEALED_ROUTE'); END;
CREATE TRIGGER notice_id_locked BEFORE UPDATE OF id,scope,owner,source,instance,generation,project_id,channel,destination,purpose ON notice_targets
  BEGIN SELECT RAISE(ABORT,'SEALED_ROUTE_IDENTITY'); END;
CREATE TRIGGER notice_locked BEFORE UPDATE OF id,scope,target,revision,event_id,kind,created,actor,seat,transport,purpose,delivery_key,original,envelope,digest,fingerprint ON notice_outbox
  BEGIN SELECT RAISE(ABORT,'SEALED_ENVELOPE'); END;
CREATE TRIGGER notice_final BEFORE UPDATE ON notice_outbox WHEN OLD.status IN ('simulated','accepted','frozen','suppressed','failed')
  BEGIN SELECT RAISE(ABORT,'FINAL_ENVELOPE'); END;
CREATE TRIGGER notice_kept BEFORE DELETE ON notice_outbox BEGIN SELECT RAISE(ABORT,'SEALED_ENVELOPE'); END;
CREATE TRIGGER notice_request_locked BEFORE UPDATE ON notice_requests BEGIN SELECT RAISE(ABORT,'SEALED_REQUEST'); END;
CREATE TRIGGER notice_request_kept BEFORE DELETE ON notice_requests BEGIN SELECT RAISE(ABORT,'SEALED_REQUEST'); END;
CREATE TRIGGER notice_log_locked BEFORE UPDATE ON notice_log BEGIN SELECT RAISE(ABORT,'SEALED_NOTICE_EVENT'); END;
CREATE TRIGGER notice_log_kept BEFORE DELETE ON notice_log BEGIN SELECT RAISE(ABORT,'SEALED_NOTICE_EVENT'); END;


-- An approved goal can produce a proposal only. The user's existing workspace writer creates actual tasks.
CREATE TABLE goal_drafts (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, creator TEXT NOT NULL, origin TEXT NOT NULL,
  team_revision INTEGER NOT NULL, created INTEGER NOT NULL, message_id TEXT, reply_id TEXT, call_id TEXT UNIQUE,
  original TEXT NOT NULL, digest TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('draft','pending','applied','declined','conflict')),
  version INTEGER NOT NULL, changed INTEGER NOT NULL, packet TEXT, proof TEXT, decision TEXT
) STRICT;
CREATE INDEX goal_drafts_list ON goal_drafts(scope,state,changed);
CREATE TRIGGER goal_drafts_source BEFORE UPDATE OF id,scope,creator,origin,team_revision,created,message_id,reply_id,call_id,original,digest
  ON goal_drafts BEGIN SELECT RAISE(ABORT,'SEALED_GOAL'); END;
CREATE TRIGGER goal_drafts_history BEFORE UPDATE ON goal_drafts WHEN OLD.state IN ('applied','declined','conflict') OR
  (OLD.state='pending' AND (NEW.proof IS NOT OLD.proof OR NEW.packet IS NOT OLD.packet OR NEW.state NOT IN ('applied','conflict')))
  BEGIN SELECT RAISE(ABORT,'FINAL_GOAL'); END;
CREATE TRIGGER goal_drafts_kept BEFORE DELETE ON goal_drafts BEGIN SELECT RAISE(ABORT,'SEALED_GOAL'); END;
