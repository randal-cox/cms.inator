-- Where pasted, dragged-in, or opened words are in one exact version of an entry's text: `revision` is the file's Git blob, and the places are
-- in the text below its fields. Neither the words nor who saved them are here: the version has both.
CREATE TABLE arrivals (revision TEXT NOT NULL, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL, kind TEXT NOT NULL, PRIMARY KEY (revision, start_at)) WITHOUT ROWID;
