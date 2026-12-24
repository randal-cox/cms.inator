/* cms.inator: unsaved work, kept in this browser until it's saved. Each tab keeps its own copy, so two tabs never write over
   each other. Copies are found by whose they are and the entry's address: "cms:<person>:<collection>/<slug>#<tab>". A new
   entry has no address yet, so its copies are at "<collection>/#<tab>". */
const at = (person, collection, slug) => `cms:${person}:${collection}/${slug ?? ''}`;
let tabs = 0;

/** @param {Storage | null} storage  A browser that won't keep anything makes `set` say false, and nothing else. */
export function keptWork(storage, person, collection, tab = `${Date.now().toString(36)}${(++tabs).toString(36)}${Math.random().toString(36).slice(2, 8)}`) {
  const mine = slug => `${at(person, collection, slug)}#${tab}`;
  const read = key => { try { const v = JSON.parse(storage.getItem(key) ?? 'null'); return typeof v?.text === 'string' ? { ...v, key } : null; } catch { return null; } };
  return {
    /** Keep this tab's copy, or with null let it go. False if this browser wouldn't. */
    set(slug, v) { try { if (v) storage?.setItem(mine(slug), JSON.stringify(v)); else storage?.removeItem(mine(slug)); return !!storage; } catch { return false; } },
    /** Every copy kept for that entry, newest first. */
    all(slug) {
      const start = at(person, collection, slug), keys = [];
      try { for (let i = 0; i < (storage?.length ?? 0); i++) { const k = storage.key(i); if (k === start || k?.startsWith(start + '#')) keys.push(k); } } catch { return []; }
      return keys.map(read).filter(Boolean).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    },
    drop(key) { try { storage?.removeItem(key); } catch { /* it's offered again next time */ } }
  };
}
