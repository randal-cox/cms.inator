-- Which public entry is this person's own (its slug in the people collection), set by an admin.
ALTER TABLE people ADD COLUMN entry TEXT;
CREATE UNIQUE INDEX people_entry ON people(entry) WHERE entry IS NOT NULL;
