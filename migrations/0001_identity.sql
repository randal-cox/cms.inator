-- People and how they sign in. Personal data: this lives in D1, never in a repository.
-- Times are milliseconds since 1970. Secrets (session and flow tokens) are kept only as SHA-256 hashes.

CREATE TABLE people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- Every way a person can sign in. An email's subject is the address; a provider's is its own permanent id.
CREATE TABLE methods (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id),
  label TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX methods_person ON methods(person_id);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES people(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_person ON sessions(person_id);

-- A sign-in under way: waiting for an emailed code (kind 'email') or for a provider to answer (kind 'provider').
CREATE TABLE flows (
  id_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  email TEXT,
  code_hash TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  provider TEXT,              -- the provider to use, or the one to link once the code proves the email
  subject TEXT,
  label TEXT,
  link_person TEXT REFERENCES people(id),   -- set when a signed-in person is adding a method
  return_to TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX flows_email ON flows(email, created_at);

-- Which groups a person was put in. What a group means is content (content/groups/*.yml), not a row here.
CREATE TABLE grants (
  person_id TEXT NOT NULL REFERENCES people(id),
  group_id TEXT NOT NULL,
  granted_by TEXT REFERENCES people(id),
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (person_id, group_id)
);

-- Who changed whose access, and when. Only ever added to.
CREATE TABLE access_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor TEXT,
  action TEXT NOT NULL,
  person_id TEXT NOT NULL,
  detail TEXT NOT NULL
);
