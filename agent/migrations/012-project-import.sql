-- Workspace-only bindings. Paths and role acknowledgements never go into project JSON or delivery archives.
CREATE TABLE project_imports (
  scope TEXT PRIMARY KEY REFERENCES studio_projects(scope),
  kind TEXT NOT NULL CHECK(kind IN ('local','server','github')),
  locator TEXT NOT NULL, report TEXT NOT NULL CHECK(json_valid(report)),
  ticket TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL, updated INTEGER NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE project_intake (
  scope TEXT PRIMARY KEY REFERENCES project_imports(scope), root TEXT NOT NULL,
  source_rev INTEGER NOT NULL, project_digest TEXT NOT NULL, lead TEXT NOT NULL, architect TEXT NOT NULL,
  proposals TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(proposals)), accepted INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE role_receipts (
  scope TEXT NOT NULL, member TEXT NOT NULL, digest TEXT NOT NULL, loaded INTEGER NOT NULL,
  PRIMARY KEY(scope,member)
) STRICT;
