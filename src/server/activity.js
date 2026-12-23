/* cms.inator: what's been done here, by whom: changes to people and roles (which people.js writes), and to content. */
export const PER_PAGE = 100;

export function createActivity({ db, now = Date.now }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  const PEOPLE = `SELECT 'people' AS kind, l.id, l.at, l.action, l.detail, l.actor IS NULL AS setup, a.name AS actor, a.id IS NOT NULL AS actor_here, p.name AS person, p.id IS NOT NULL AS person_here, NULL AS collection, NULL AS slug FROM access_log l
    LEFT JOIN people a ON a.id = l.actor LEFT JOIN people p ON p.id = l.person_id`;
  const CONTENT = `SELECT 'content' AS kind, l.id, l.at, l.action, l.detail, 0 AS setup, a.name AS actor, a.id IS NOT NULL AS actor_here, NULL AS person, 0 AS person_here, l.collection, l.slug FROM content_log l LEFT JOIN people a ON a.id = l.actor`;
  return {
    /** Note a change to content that has just been made. It's done by now, so failing to note it must not say it wasn't. */
    async add({ actor, action, collection = '', slug, detail = '', revision = null }) {
      try {
        // An entry's record goes with it to its new address.
        if (action === 'rename') await q('UPDATE content_log SET slug = ? WHERE collection = ? AND slug = ?', slug, collection, detail).run();
        await q('INSERT INTO content_log (at, actor, action, collection, slug, detail, revision) VALUES (?, ?, ?, ?, ?, ?, ?)', now(), actor, action, collection, slug, detail, revision).run();
      } catch (e) { console.error('cms.inator: this change was made, but not noted:', action, e?.message); }
    },
    /** Who has worked on an entry's latest draft: whoever started it, or asked for its review. Their ids. */
    async workers({ collection, slug }) {
      return (await q(`SELECT DISTINCT actor FROM content_log WHERE collection = ?1 AND slug = ?2 AND action IN ('start', 'submit')
        AND id >= (SELECT coalesce(max(id), 0) FROM content_log WHERE collection = ?1 AND slug = ?2 AND action = 'start')`, collection, slug).all()).results.map(r => r.actor);
    },
    /** What was approved, sent back, or published of an entry, oldest first: [{ action, by, at, revision }]. `by` is null for someone who has left. */
    async decisions({ collection, slug }) {
      return (await q(`SELECT l.action, a.name AS by, l.at, l.revision FROM content_log l LEFT JOIN people a ON a.id = l.actor
        WHERE l.collection = ? AND l.slug = ? AND l.revision IS NOT NULL AND l.action IN ('approve', 'return', 'publish') ORDER BY l.id`, collection, slug).all()).results;
    },
    /** One page, newest first. `show`: 'people', 'content', or both. */
    async list({ show = '', page = 1 } = {}) {
      const from = { people: PEOPLE, content: CONTENT }[show] ?? `${PEOPLE} UNION ALL ${CONTENT}`;
      const { results } = await q(`SELECT * FROM (${from}) ORDER BY at DESC, kind, id DESC LIMIT ? OFFSET ?`, PER_PAGE + 1, (page - 1) * PER_PAGE).all();
      return { log: results.slice(0, PER_PAGE), more: results.length > PER_PAGE };
    }
  };
}
