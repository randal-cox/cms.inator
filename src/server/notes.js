/* cms.inator: notes on a draft, between the people working on it. Personal, and sometimes blunt, so they're kept in the
   database and never in the repository. Who may read or write one is for content.js to decide. */
import { Refused } from './people.js';

export const MAX_NOTE = 2000;

export function createNotes({ db, now = Date.now }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  /** The note's text, tidied, or '' for none. */
  function check(text) {
    if (text != null && typeof text !== 'string') throw new Refused('A note has to be text.');
    const s = (text ?? '').replace(/\r\n?/g, '\n').trim();
    if (s.length > MAX_NOTE) throw new Refused(`Keep a note under ${MAX_NOTE} characters.`);
    return s;
  }
  return {
    check,
    async add({ collection, slug }, { person, text, action = null }) { await q('INSERT INTO notes (collection, slug, person_id, at, action, text) VALUES (?, ?, ?, ?, ?, ?)', collection, slug, person, now(), action, text).run(); },
    /** A draft's notes, oldest first. */
    async on({ collection, slug }) { return (await q('SELECT n.at, n.action, n.text, p.name AS by FROM notes n JOIN people p ON p.id = n.person_id WHERE n.collection = ? AND n.slug = ? AND n.closed = 0 ORDER BY n.id', collection, slug).all()).results; },
    /** The newest note on each draft that has one, by "collection/slug". */
    async latest() {
      const { results } = await q('SELECT n.collection, n.slug, n.at, n.action, n.text, p.name AS by FROM notes n JOIN people p ON p.id = n.person_id WHERE n.id IN (SELECT max(id) FROM notes WHERE closed = 0 GROUP BY collection, slug)').all();
      return new Map(results.map(({ collection, slug, ...n }) => [`${collection}/${slug}`, n]));
    },
    /** Who has left a note on this draft: their ids. */
    async writers({ collection, slug }) { return (await q('SELECT DISTINCT person_id FROM notes WHERE collection = ? AND slug = ? AND closed = 0', collection, slug).all()).results.map(r => r.person_id); },
    async close({ collection, slug }) { await q('UPDATE notes SET closed = 1 WHERE collection = ? AND slug = ? AND closed = 0', collection, slug).run(); }
  };
}
