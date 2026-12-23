-- Versions of a text that its writer hasn't saved yet, or has: each is one person's own, and nobody else's to see. Kept here, never in the
-- repository. They go when their writer deletes them, when they're old (src/server/kept.js says when), and with the account.
CREATE TABLE kept_versions (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  person_id TEXT NOT NULL REFERENCES people(id),
  collection TEXT NOT NULL,
  slug TEXT NOT NULL,
  at INTEGER NOT NULL,           -- when the text was as it is here, by this server's clock
  kind TEXT NOT NULL,            -- 'auto', 'saved', 'restored', or 'set-aside'
  name TEXT,                     -- its writer's name for it
  sent TEXT,                     -- made once for each version, so sending one twice doesn't keep it twice
  about TEXT NOT NULL,           -- why it was made, how many words, and so on, as JSON. Never any of the text
  front TEXT NOT NULL,           -- the entry's fields as they were saved then, which say who may read it
  enc TEXT NOT NULL,
  body BLOB NOT NULL,            -- the text, compressed
  bytes INTEGER NOT NULL,
  UNIQUE (person_id, sent)
);
CREATE INDEX kept_versions_entry ON kept_versions(person_id, collection, slug, at);
CREATE INDEX kept_versions_age ON kept_versions(at);
