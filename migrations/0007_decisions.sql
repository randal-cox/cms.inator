-- Which exact text a decision was about: the file's Git blob, so an approval can't be taken for approval of a later text.
-- Empty for anything decided before this, and for what isn't a decision.
ALTER TABLE content_log ADD COLUMN revision TEXT;
