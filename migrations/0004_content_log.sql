-- Who did what to the site's content through the CMS. GitHub knows who wrote each change, but not who published it:
-- there, that's always the site's app.
CREATE TABLE content_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  collection TEXT NOT NULL,   -- '' for a picture
  slug TEXT NOT NULL,         -- moves with the entry; for a picture, its file name
  detail TEXT NOT NULL
);
CREATE INDEX content_log_entry ON content_log(collection, slug);
CREATE INDEX content_log_actor ON content_log(actor);
