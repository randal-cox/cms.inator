/* cms.inator: lists people have saved, to come back to. Each is one person's own: a name, which list, and what it asks for. */
import { Refused } from './people.js';
import { askOf, queryOf } from './listing.js';

export const MAX_VIEWS = 30;

export function createViews({ db, now = Date.now }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  return {
    /** Someone's saved lists, by name: [{ id, name, list, query }]. `list` is a collection, or '' for everything. */
    list: async person => (await q('SELECT id, name, list, query FROM views WHERE person_id = ? ORDER BY name COLLATE NOCASE, id', person).all()).results,
    /** Save one. The same name on the same list is changed, not added. The caller checks that there is such a list. */
    async save(person, { name, list, query }) {
      name = String(name ?? '').replace(/\s+/g, ' ').trim(); query = queryOf(askOf(new URLSearchParams(String(query ?? ''))), { keep: true });
      if (!name) throw new Refused('Give the view a name.');
      if (name.length > 60) throw new Refused('Keep the name under 60 characters.');
      if (!query) throw new Refused('Choose something to show first, then save it.');
      if (query.length > 1000) throw new Refused('That\'s too much to save as a view.');
      const r = await q('INSERT INTO views (person_id, name, list, query, at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT count(*) FROM views WHERE person_id = ?1) < ?6 OR EXISTS (SELECT 1 FROM views WHERE person_id = ?1 AND list = ?3 AND name = ?2) ON CONFLICT DO UPDATE SET query = ?4, at = ?5', person, name, list, query, now(), MAX_VIEWS).run();
      if (!r.meta.changes) throw new Refused(`You have ${MAX_VIEWS} views, which is the most. Delete one first.`, 409);
      return { name, list, query };
    },
    /** Delete one of this person's own. Someone else's, or one that's gone, is left alone without a word. */
    remove: async (person, id) => { await q('DELETE FROM views WHERE person_id = ? AND id = ?', person, Number(id) || 0).run(); }
  };
}
