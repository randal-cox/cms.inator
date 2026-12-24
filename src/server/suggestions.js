/* cms.inator: changes readers suggest, and what became of each. Who may suggest one, see it, or decide on it is for content.js to say. */
import { Refused } from './people.js';
import { landed } from '../content/quote.js';

export const MAX_SUGGESTION = 2000, MOST_HERE = 5, MOST_WAITING = 20, MOST_A_DAY = 40;
const DAY = 24 * 60 * 60 * 1000, SETTLED = 60 * 1000;

export function createSuggestions({ db, now = Date.now }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  /** Tidied text. Marks that hide words, or turn their order round, are taken out: an editor has to see what they'd be using. */
  function words(v, what) {
    if (v != null && typeof v !== 'string') throw new Refused(`${what} has to be text.`);
    const s = (v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ue000-\uf8ff\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u3164\uffa0\u{e0000}-\u{e0fff}]/gu, '').trim();
    if (s.length > MAX_SUGGESTION) throw new Refused(`${what} is too long. Keep it under ${MAX_SUGGESTION} characters.`);
    return s;
  }
  const idOf = id => (Number.isSafeInteger(id) ? id : -1);
  return {
    words,
    /** Keep one. The limits are asked in the same step, so sending many at once doesn't get round them. */
    async add({ collection, slug }, { person, quote, text, why }) {
      await q('DELETE FROM suggestions WHERE state = \'withdrawn\' AND at <= ?', now() - DAY).run();
      const r = await q(`INSERT INTO suggestions (collection, slug, person_id, at, quote, text, why) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
        WHERE (SELECT count(*) FROM suggestions WHERE person_id = ?3 AND state = 'waiting') < ${MOST_WAITING} AND (SELECT count(*) FROM suggestions WHERE person_id = ?3 AND state = 'waiting' AND collection = ?1 AND slug = ?2) < ${MOST_HERE}
          AND (SELECT count(*) FROM suggestions WHERE person_id = ?3 AND at > ?8) < ${MOST_A_DAY}`, collection, slug, person, now(), quote, text, why, now() - DAY).run();
      if (!r.meta.changes) throw new Refused('You\'ve sent a lot of suggestions. Give the editors a chance to look at those first.', 429);
    },
    /** The ones waiting on an entry, oldest first, with who made each. */
    async on({ collection, slug }) { return (await q(`SELECT s.id, s.at, s.quote, s.text, s.why, p.name AS by FROM suggestions s JOIN people p ON p.id = s.person_id WHERE s.collection = ? AND s.slug = ? AND s.state = 'waiting' ORDER BY s.id`, collection, slug).all()).results; },
    /** How many wait on each entry, by "collection/slug", and how many are in a draft. */
    async counts() { return new Map((await q(`SELECT collection, slug, sum(state = 'waiting') AS waiting, sum(state = 'used' AND decided_at <= ?) AS used FROM suggestions WHERE state IN ('waiting', 'used') GROUP BY collection, slug`, now() - SETTLED).all()).results.map(r => [`${r.collection}/${r.slug}`, r])); },
    /**
     * An entry with no draft has none its suggestions could be in. If one still says so, the draft was merged or closed on GitHub, or a step here
     * failed. It's on the site if its words are; if not, it waits again. Ones from the last minute are left alone: their save may still be finishing.
     */
    async settle({ collection, slug }, { text, sha }) {
      const late = (await q('SELECT id, quote, text, revision FROM suggestions WHERE collection = ? AND slug = ? AND state = \'used\' AND decided_at <= ?', collection, slug, now() - SETTLED).all()).results;
      for (const s of late) await (s.revision === sha || landed(text, s.quote, s.text) ? q('UPDATE suggestions SET state = \'published\' WHERE id = ? AND state = \'used\'', s.id) : q('UPDATE suggestions SET state = \'waiting\', decided_by = NULL, decided_at = NULL, revision = NULL WHERE id = ? AND state = \'used\'', s.id)).run();
    },
    /** One person's own, newest first. Who decided is left out: that's between the editors. */
    async of(person) { return (await q('SELECT id, collection, slug, at, quote, text, why, state, reply FROM suggestions WHERE person_id = ? AND state <> \'withdrawn\' ORDER BY id DESC LIMIT 100', person).all()).results; },
    /** Take back one's own, while it waits. The words go at once. That there was one is kept for a day, so sending and taking back has a limit. */
    async withdraw(person, id) { return (await q('UPDATE suggestions SET state = \'withdrawn\', quote = \'\', text = \'\', why = \'\' WHERE id = ? AND person_id = ? AND state = \'waiting\'', idOf(id), person).run()).meta.changes > 0; },
    async decline({ collection, slug }, { id, by, reply }) { return (await q('UPDATE suggestions SET state = \'declined\', decided_by = ?, decided_at = ?, reply = ? WHERE id = ? AND collection = ? AND slug = ? AND state = \'waiting\'', by, now(), reply, idOf(id), collection, slug).run()).meta.changes > 0; },
    /** These went into a text that has just been saved. */
    async used({ collection, slug }, { ids, by, revision }) { await q('UPDATE suggestions SET state = \'used\', decided_by = ?, decided_at = ?, revision = ? WHERE collection = ? AND slug = ? AND state = \'waiting\' AND id IN (SELECT value FROM json_each(?))', by, now(), revision, collection, slug, JSON.stringify(ids.map(idOf))).run(); },
    /** The draft they went into was published, or thrown away, which leaves them waiting again. Or the entry has a new address. */
    async published({ collection, slug }) { await q('UPDATE suggestions SET state = \'published\' WHERE collection = ? AND slug = ? AND state = \'used\'', collection, slug).run(); },
    async discarded({ collection, slug }) { await q('UPDATE suggestions SET state = \'waiting\', decided_by = NULL, decided_at = NULL, revision = NULL WHERE collection = ? AND slug = ? AND state = \'used\'', collection, slug).run(); },
    /** The entry they were about is gone, and a new one is starting at its address. Theirs may quote what the new one's writers were never to read. */
    async ended({ collection, slug }) { await q('UPDATE suggestions SET state = \'declined\' WHERE collection = ? AND slug = ? AND state IN (\'waiting\', \'used\')', collection, slug).run(); },
    async moved({ collection, slug }, to) { await q('UPDATE suggestions SET slug = ? WHERE collection = ? AND slug = ?', to, collection, slug).run(); }
  };
}
