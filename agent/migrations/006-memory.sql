-- A visible revision is distinct from the most recent draft. A decision never edits a revision.
CREATE TABLE knowledge (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, account TEXT NOT NULL, layer TEXT NOT NULL,
  member TEXT NOT NULL, head INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 0, epoch INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX knowledge_project ON knowledge(scope,layer,member);
CREATE INDEX knowledge_global ON knowledge(account,layer,active);
CREATE TABLE documents (
  id TEXT NOT NULL REFERENCES knowledge(id), revision INTEGER NOT NULL, author TEXT NOT NULL,
  title TEXT NOT NULL, content TEXT NOT NULL, meta TEXT NOT NULL CHECK(json_valid(meta)),
  digest TEXT NOT NULL, at INTEGER NOT NULL, seq INTEGER PRIMARY KEY, UNIQUE(id,revision)
) STRICT;
CREATE VIRTUAL TABLE document_search USING fts5(title,content,tokenize='trigram');
CREATE TRIGGER documents_added AFTER INSERT ON documents BEGIN
  INSERT INTO document_search(rowid,title,content) VALUES(new.rowid,new.title,new.content);
END;
CREATE TRIGGER documents_locked BEFORE UPDATE ON documents BEGIN SELECT RAISE(ABORT,'IMMUTABLE_DOCUMENT'); END;
CREATE TRIGGER documents_kept BEFORE DELETE ON documents BEGIN SELECT RAISE(ABORT,'IMMUTABLE_DOCUMENT'); END;
CREATE TABLE knowledge_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, revision INTEGER NOT NULL, action TEXT NOT NULL,
  author TEXT NOT NULL, detail TEXT NOT NULL CHECK(json_valid(detail)), at INTEGER NOT NULL,
  FOREIGN KEY(id,revision) REFERENCES documents(id,revision)
) STRICT;
CREATE INDEX knowledge_trace ON knowledge_log(id,revision,action);
CREATE TRIGGER knowledge_log_lock BEFORE UPDATE ON knowledge_log BEGIN SELECT RAISE(ABORT,'IMMUTABLE_DECISION'); END;
CREATE TRIGGER knowledge_log_keep BEFORE DELETE ON knowledge_log BEGIN SELECT RAISE(ABORT,'IMMUTABLE_DECISION'); END;
CREATE TABLE knowledge_sync (
  scope TEXT NOT NULL, directory TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, file_digest TEXT NOT NULL,
  direction TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(scope,directory), UNIQUE(scope,id),
  FOREIGN KEY(id,revision) REFERENCES documents(id,revision)
) STRICT;
CREATE TABLE input_settings (
  scope TEXT NOT NULL, task TEXT NOT NULL, version INTEGER NOT NULL, config TEXT NOT NULL CHECK(json_valid(config)),
  at INTEGER NOT NULL, PRIMARY KEY(scope,task)
) STRICT;
CREATE TABLE input_documents (
  run_id TEXT NOT NULL REFERENCES runs(id), id TEXT NOT NULL, revision INTEGER NOT NULL,
  PRIMARY KEY(run_id,id), FOREIGN KEY(id,revision) REFERENCES documents(id,revision)
) STRICT;
CREATE INDEX input_source ON input_documents(id,run_id);
CREATE TABLE handovers (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, scope TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id), task TEXT NOT NULL, member TEXT NOT NULL, kind TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)), digest TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE INDEX handover_scope ON handovers(scope,task,seq);
CREATE INDEX handover_run ON handovers(run_id,seq);
CREATE TRIGGER handover_lock BEFORE UPDATE ON handovers BEGIN SELECT RAISE(ABORT,'IMMUTABLE_HANDOVER'); END;
CREATE TRIGGER handover_keep BEFORE DELETE ON handovers BEGIN SELECT RAISE(ABORT,'IMMUTABLE_HANDOVER'); END;
