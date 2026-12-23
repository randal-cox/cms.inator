-- Lists of content people have saved for themselves.
CREATE TABLE views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id TEXT NOT NULL REFERENCES people(id),
  name TEXT NOT NULL,
  list TEXT NOT NULL,         -- a collection's name, or '' for everything
  query TEXT NOT NULL,        -- what it asks for, as in the page's address
  at INTEGER NOT NULL,
  UNIQUE (person_id, list, name)
);
