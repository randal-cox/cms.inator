/* cms.inator: versions of a text, kept for its writer as they work, whether or not they've saved. They hold unsaved and sometimes
   restricted writing, so each is only ever its writer's: every question here names the person, and content.js asks first whether they
   may still open the entry. draft.inator's Versions panel shows them; its rules for thinning them out are used here too. */
import { Refused } from './people.js';
import { countWords, pack, prunePlan, pruneTotal, unpack, VERSION_KINDS, VERSION_REASONS, wordDelta } from '../../vendor/draft-inator/editor/versions.js';

const DAY = 864e5;
/** How long an unnamed version is kept, in days. One with a name stays until its writer deletes it. */
export const KEEP = { auto: 30, other: 90 };
export const ROOM = { entry: 5e6, person: 25e6, versions: 1000, name: 120 };   // bytes are compressed

/** Delete the old ones. The worker's clock does this too, so it doesn't wait for anyone to come back. */
export const tidyKept = (db, now) => db.prepare('DELETE FROM kept_versions WHERE name IS NULL AND at <= CASE kind WHEN \'auto\' THEN ?1 ELSE ?2 END').bind(now - KEEP.auto * DAY, now - KEEP.other * DAY).run();

const full = () => Object.assign(new Refused('There\'s no room for more versions. Delete some you\'ve named or saved.', 413), { code: 'full' });
const gone = () => Object.assign(new Refused('That version is no longer here.', 404), { code: 'not-found' });
const short = v => (typeof v === 'string' && v.length <= 64 ? v : null);

export function createKept({ db, now = Date.now }) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args), COLS = 'n, id, at, kind, name, about, bytes';
  const told = r => ({ id: r.id, at: new Date(r.at).toISOString(), kind: r.kind, ...(r.name && { name: r.name }), ...JSON.parse(r.about), removable: true });
  const named = name => { const s = String(name ?? '').replace(/\s+/g, ' ').trim(); if (s.length > ROOM.name) throw new Refused(`Keep the name under ${ROOM.name} characters.`); return s || null; };
  const all = async (person, { collection, slug }) => (await q(`SELECT ${COLS} FROM kept_versions WHERE person_id = ? AND collection = ? AND slug = ? ORDER BY at DESC, n DESC`, person, collection, slug).all()).results;
  const one = async (person, { collection, slug }, id) => await q('SELECT * FROM kept_versions WHERE person_id = ? AND collection = ? AND slug = ? AND id = ?', person, collection, slug, String(id)).first() ?? (() => { throw gone(); })();
  const textOf = r => unpack({ enc: r.enc, data: r.body });
  const drop = (person, ids) => q('DELETE FROM kept_versions WHERE person_id = ? AND id IN (SELECT value FROM json_each(?))', person, JSON.stringify(ids)).run();
  /** As draft.inator's rules want them. */
  const forRules = rows => rows.map(r => ({ id: r.id, n: r.n, at: new Date(r.at).toISOString(), kind: r.kind, name: r.name, sitting: r.about && JSON.parse(r.about).sitting, stored: r.bytes, doc: `${r.collection}/${r.slug}` }));

  return {
    /** Someone's versions of an entry, newest first: { items, more }. `before`: only those older than this one. */
    async list(person, at, { before = null, limit = 50 } = {}) {
      let rows = await all(person, at); if (before) { const i = rows.findIndex(r => r.id === before); rows = i < 0 ? [] : rows.slice(i + 1); }
      const most = Math.min(200, Math.max(1, Math.floor(Number(limit)) || 50)); return { items: rows.slice(0, most).map(told), more: rows.length > most };
    },
    /** One, with its text, and the entry's fields as they were (`front`), for whoever checks who may read it. */
    async read(person, at, id) { const r = await one(person, at, id); return { ...told(r), text: await textOf(r), front: r.front }; },
    /**
     * Keep a version. The text it already has makes no second one, though saving or naming it marks the one there. `age`: how
     * long ago the text was like this, in milliseconds, since computers' own clocks differ. `key`: sent again with a repeat.
     * @returns {Promise<{ version: object, newer: object | null, unchanged?: boolean }>}  `newer`: one that's come since `base`.
     */
    async add(person, at, { text, kind = 'auto', reason, name, base, restoredFrom, sitting, age, key }, front) {
      if (typeof text !== 'string' || !VERSION_KINDS.includes(kind)) throw new Refused('Send the text, and what kind of version it is.');
      const called = named(name), sent = short(key), t = now(), when = t - Math.min(7 * DAY, Math.max(0, Number(age) || 0)); await tidyKept(db, t);
      const again = async () => { const r = sent && await q(`SELECT ${COLS} FROM kept_versions WHERE person_id = ? AND sent = ?`, person, sent).first(); return r ? { version: told(r), newer: null, unchanged: true } : null; };
      const had = await again(); if (had) return had;
      const rows = await all(person, at), prior = rows.find(r => r.at <= when), newest = rows[0], newer = newest && base && newest.id !== base ? told(newest) : null;
      const before = prior ? await textOf(await one(person, at, prior.id)) : null;
      if (prior && before === text && kind !== 'restored' && (kind === 'auto' || !called || !prior.name || prior.name === called)) {
        if (kind !== 'auto') await q('UPDATE kept_versions SET kind = ?, name = ?, sent = ? WHERE person_id = ? AND id = ?', prior.kind === 'auto' ? kind : prior.kind, called ?? prior.name, sent, person, prior.id).run();
        return { version: told(await one(person, at, prior.id)), newer: null, unchanged: true };
      }
      const { enc, data } = await pack(text), delta = wordDelta(before ?? '', text), id = crypto.randomUUID();
      const about = { reason: VERSION_REASONS.includes(reason) ? reason : { saved: 'save', restored: 'restore', 'set-aside': 'recovered' }[kind] ?? 'timer', base: short(base) ?? prior?.id ?? null, ...(short(restoredFrom) && { restoredFrom }), sitting: short(sitting), words: countWords(text), size: text.length, added: delta.added, removed: delta.removed, ...(delta.spacing && { spacing: true }) };
      // Room: this entry's first, and then everything this person has. The newest of each entry, and any that were saved or named, aren't thinned out.
      const next = { n: Infinity, id, at: when, kind, name: called, about: JSON.stringify(about), bytes: data.byteLength }, plan = prunePlan(forRules([next, ...rows]), { now: t, limits: { keepAllHours: 24, keepSittingsDays: KEEP.auto, keepWeekly: false, perDocumentBytes: ROOM.entry, maxVersions: ROOM.versions } });
      const others = (await q(`SELECT ${COLS}, collection, slug FROM kept_versions WHERE person_id = ?`, person).all()).results.filter(r => !plan.remove.includes(r.id)), most = pruneTotal(forRules([{ ...next, ...at }, ...others]), ROOM.person);
      const out = new Set([...plan.remove, ...most.remove]); if (plan.over || most.over || rows.filter(r => !out.has(r.id)).length >= ROOM.versions) throw full();
      if (out.has(id)) return { version: told(prior ?? next), newer: null, unchanged: true };   // a late one, from a time that's been thinned out already
      const made = await q('INSERT INTO kept_versions (id, person_id, collection, slug, at, kind, name, sent, about, front, enc, body, bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', id, person, at.collection, at.slug, when, kind, called, sent, next.about, front, enc, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), next.bytes).run();
      if (!made.meta.changes) return await again() ?? (() => { throw new Error('A version could not be kept.'); })();   // the same one, sent twice at once
      if (out.size) await drop(person, [...out]);
      return { version: told(next), newer };
    },
    async rename(person, at, id, name) { const r = await one(person, at, id), called = named(name); await q('UPDATE kept_versions SET name = ? WHERE person_id = ? AND id = ?', called, person, r.id).run(); return told({ ...r, name: called }); },
    async remove(person, at, id) { await drop(person, [(await one(person, at, id)).id]); },
    count: async person => (await q('SELECT count(*) AS n FROM kept_versions WHERE person_id = ?', person).first()).n,
    /** Everything one person has here, gone. */
    async clear(person) { return (await q('DELETE FROM kept_versions WHERE person_id = ?', person).run()).meta.changes; },
    /** An entry's address has changed: everyone's versions of it go along. */
    async moved({ collection, slug }, to) { await q('UPDATE kept_versions SET slug = ? WHERE collection = ? AND slug = ?', to, collection, slug).run(); }
  };
}
