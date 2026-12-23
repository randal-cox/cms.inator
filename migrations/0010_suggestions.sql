-- Changes readers suggest to what's on the site. Kept here, not in the repository: they're one person's words to the editors, not the site's.
CREATE TABLE suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection TEXT NOT NULL,
  slug TEXT NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id),
  at INTEGER NOT NULL,
  quote TEXT NOT NULL,                    -- the words on the page
  text TEXT NOT NULL,                     -- what they could say instead; empty to take them out
  why TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'waiting',  -- then 'used' (in a draft), 'published', 'declined', or 'withdrawn' (its words are gone, and the row goes a day later)
  decided_by TEXT REFERENCES people(id),
  decided_at INTEGER,
  revision TEXT,                          -- the exact text it was used in: the file's Git blob
  reply TEXT NOT NULL DEFAULT ''
);
CREATE INDEX suggestions_entry ON suggestions(collection, slug, state);
CREATE INDEX suggestions_person ON suggestions(person_id, state);
