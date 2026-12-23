-- What writers and editors say to each other about a draft. Kept here, not in the repository, which may be public.
-- Shown only while there's a draft, and closed when the next one starts, so that one starts clean.
CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection TEXT NOT NULL,
  slug TEXT NOT NULL,
  person_id TEXT NOT NULL REFERENCES people(id),
  at INTEGER NOT NULL,
  action TEXT,                -- what it came with: 'submit', 'approve', 'return', or nothing
  text TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX notes_entry ON notes(collection, slug, closed);
