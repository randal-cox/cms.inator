-- Who asked for a code, so one visitor can't use up another person's. It's their internet address and the email asked for, scrambled
-- together with a key that isn't in the database, and it's cleared within 15 minutes (tidy, in src/server/sign-in.js).
ALTER TABLE flows ADD COLUMN visitor TEXT;
