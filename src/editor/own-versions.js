/* cms.inator: the writer's own versions of a text, kept by the site as they work, in the shape draft.inator's Versions panel asks for.
   A new entry has no address until its first save, so until then its versions wait in this tab, and are sent along after. */
const HELD = 100;

/**
 * @param {{ ask: (path: string, options?: object) => Promise<object>, at: () => string | null, now?: () => number }} o
 *   `at`: where the entry's versions are, or null while it has no address.
 */
export function ownVersions({ ask, at, now = Date.now }) {
  let held = [], sending = null, n = 0; const sent = new Map(), real = id => sent.get(id) ?? id;
  const post = (path, body) => ask(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const plain = ({ text, fields, taken, ...info }) => info, find = id => held.find(v => v.id === id) ?? (() => { throw Object.assign(new Error('That version is no longer here.'), { code: 'not-found' }); })();
  /** Send what was held, oldest first. If one can't go, it and those after it stay held, and the next request tries again. */
  const settle = () => (sending ??= (async () => {
    while (held.length) { const v = held[0], r = await post(at(), { ...v.fields, name: v.name, base: real(v.fields.base), restoredFrom: real(v.fields.restoredFrom), age: now() - v.taken }).catch(e => { if (e.code === 'full') held.shift(); throw e; }); sent.set(v.id, r.version.id); held.shift(); }
  })().finally(() => { sending = null; }));
  function hold({ text, kind = 'auto', name, age = 0, ...fields }) {
    const last = held.at(-1);
    if (last?.text === text && kind !== 'restored' && (kind === 'auto' || !name || !last.name)) { if (kind !== 'auto') { last.kind = last.fields.kind = kind; if (name) last.name = name; } return { version: plain(last), newer: null, unchanged: true }; }
    const taken = now() - age, v = { id: `here-${++n}`, at: new Date(taken).toISOString(), kind, ...(name && { name }), reason: fields.reason, sitting: fields.sitting, words: text.split(/\s+/).filter(Boolean).length, removable: true, text, taken, fields: { ...fields, text, kind } };
    held.push(v); if (held.length > HELD) held.splice(Math.max(0, held.findIndex(x => x.kind === 'auto' && !x.name)), 1);
    return { version: plain(v), newer: null };
  }
  return {
    get where() { return at() ? 'the site' : 'this tab'; },
    async list({ before, limit = 50 } = {}) {
      if (at()) { await settle(); return ask(`${at()}?${new URLSearchParams({ limit, ...(before && { before: real(before) }) })}`); }
      const all = [...held].reverse(), from = before ? all.findIndex(v => v.id === before) + 1 : 0; return { items: all.slice(from, from + limit).map(plain), more: all.length > from + limit };
    },
    async read(id) { if (at()) { await settle(); return ask(`${at()}/${real(id)}`); } const v = find(id); return { ...plain(v), text: v.text }; },
    async add(v) { if (!at()) return hold(v); await settle(); return post(at(), { ...v, base: real(v.base), restoredFrom: real(v.restoredFrom) }); },
    async rename(id, name) { if (at()) { await settle(); return post(`${at()}/${real(id)}`, { name: String(name ?? '') }); } const v = find(id); if (name) v.name = name; else delete v.name; return plain(v); },
    async remove(id) { if (at()) { await settle(); await post(`${at()}/${real(id)}`, { remove: true }); } else { find(id); held = held.filter(v => v.id !== id); } }
  };
}
