-- Emails about drafts. Only for people who have signed in: an address an admin typed may not be theirs.
ALTER TABLE people ADD COLUMN signed_in INTEGER NOT NULL DEFAULT 0;
UPDATE people SET signed_in = 1 WHERE id IN (SELECT person_id FROM sessions);

-- The kinds of email someone has turned off. No row: they get it.
CREATE TABLE notices_off (
  person_id TEXT NOT NULL REFERENCES people(id),
  kind TEXT NOT NULL,         -- 'review' or 'work'
  PRIMARY KEY (person_id, kind)
);

-- What was sent in the last few minutes, so the same thing isn't sent twice. Cleared as it goes.
CREATE TABLE notices_sent (
  person_id TEXT NOT NULL REFERENCES people(id),
  collection TEXT NOT NULL,
  slug TEXT NOT NULL,
  event TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (person_id, collection, slug, event)
);
