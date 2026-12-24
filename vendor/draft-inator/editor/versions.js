// draft.inator: versions of a document. The storage interface the editor talks to (docs/editor.md, "Versions"), the
// default store in this browser (createBrowserVersions, on IndexedDB), and the pure parts the panel and the editor
// use: pruning, sittings, automatic-version timing, the word-by-word comparison, and Restore's plan. Plain browser
// JavaScript; also runs in Node, where the tests use an in-memory key-value store (test/versions.test.js).
//
// The proposal is docs/versions-and-save.md. Parts are adapted from the contamination writing desk
// (docs/handoffs/contamination/ on branch handoff/contamination; MIT, Randal Cox): the word tokenizer, NFC keys, and
// bounded Myers alignment of word-comparison.mjs (extended here to report deletions and insertions on both sides), the
// bounded line comparison of diff.mjs (the exact-source view), and store.mjs's semantics (append against a base,
// Restore appends with `restoredFrom`, identical text doesn't make a second version, one write at a time).

import { WORD, countWords, spaceless, wordDelta, isWord, similar, myers } from './words.js';

// ---------- Errors ----------

/** Error codes a store may throw (as `error.code`), so a host needn't import classes. */
export const VERSION_ERRORS = Object.freeze(['offline', 'conflict', 'full', 'forbidden', 'not-found']);

/** An Error with a `code` (one of VERSION_ERRORS, or the host's own), and any extra fields (`newer` for conflict). */
export function versionError(code, message, extra = {}) {
  const e = new Error(message || code);
  e.code = code;
  return Object.assign(e, extra);
}

// ---------- Records ----------

/** Why a version was made, as `reason`. 'sitting': the text as it was at the first change of a new sitting. */
export const VERSION_REASONS = Object.freeze(['pause', 'timer', 'leave', 'import', 'open-file', 'paste', 'replace', 'restore', 'save', 'recovered', 'sitting']);
/** What kind of version: made by the editor, by Save, by Restore, or a recovery copy set aside. */
export const VERSION_KINDS = Object.freeze(['auto', 'saved', 'restored', 'set-aside']);

/** Whether a host passed a store (an object with list, read, and add), rather than options or a flag. */
export const isVersionStore = v => !!v && typeof v === 'object' && ['list', 'read', 'add'].every(k => typeof v[k] === 'function');

/**
 * What the `versions` option means: off, the host's own store, or the browser store with these options.
 * Off unless given (a host's `storageKey` alone doesn't turn versions on, so no IndexedDB copy is made unasked).
 * @returns {{ on: false } | { on: true, store: object, timing: object } | { on: true, browser: { key, limits }, timing: object }}
 */
export function resolveVersions(o = {}) {
  const v = o.versions;
  if (v === undefined || v === null || v === false) return { on: false };
  if (isVersionStore(v)) return { on: true, store: v, timing: { ...AUTO_TIMING } };
  const opts = v && typeof v === 'object' ? v : {};
  const timing = { ...AUTO_TIMING, ...(opts.timing || {}) };
  if (isVersionStore(opts.store)) return { on: true, store: opts.store, timing };
  const key = opts.key || o.storageKey || 'draft-inator:' + (globalThis.location?.pathname || 'document');
  return { on: true, browser: { key, limits: opts.limits }, timing };
}

/** The label the panel shows for a version's kind: a name makes it "named". */
export function kindLabel(info) {
  if (info.name) return 'named';
  return { auto: 'automatic', saved: 'saved', restored: 'restored', 'set-aside': 'set aside' }[info.kind] || info.kind;
}

/** Whether pruning may remove it: only automatic versions without a name. */
export const prunable = info => info.kind === 'auto' && !info.name;

// ---------- Words ----------

// The tokenizer, word counts, and alignment live in words.js, shared with the merge engine (merge.js).
export { countWords, wordDelta };

/** A quick, non-cryptographic hash of a text (cyrb53), to spot identical text without reading it back. */
export function textHash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + ':' + str.length;
}

// ---------- Sittings ----------

/** A sitting ends after this long without a change (the proposal's 30 minutes), or when the page is reopened. */
export const SITTING_GAP = 30 * 60 * 1000;

/**
 * Versions grouped by sitting, newest first, for the list. Versions of one sitting share `sitting`; without it, a gap
 * of SITTING_GAP starts a new one. Each group: { sitting, from, to (ISO times), items (newest first), added, removed,
 * notable (named, saved, set-aside, and restored versions: shown on their own line even when the group is closed) }.
 * @param {Array<object>} infos  VersionInfo, newest first.
 */
export function groupSittings(infos, { gap = SITTING_GAP } = {}) {
  const groups = [];
  let cur = null;
  for (const v of infos) {
    const t = Date.parse(v.at);
    const same = cur && (v.sitting != null && cur.sitting != null ? v.sitting === cur.sitting : Date.parse(cur.items[cur.items.length - 1].at) - t < gap);
    if (!same) { cur = { sitting: v.sitting ?? null, from: v.at, to: v.at, items: [], added: 0, removed: 0, notable: [] }; groups.push(cur); }
    cur.items.push(v); cur.from = v.at;
    cur.added += v.added || 0; cur.removed += v.removed || 0;
    if (v.name || v.kind !== 'auto') cur.notable.push(v);
  }
  return groups;
}

// ---------- Pruning ----------

/** The browser store's limits (the proposal's defaults; Randal: likely too small for him, so every one is an option). */
export const DEFAULT_LIMITS = Object.freeze({
  keepAllHours: 24,                  // every automatic version from the last day
  keepSittingsDays: 30,              // then the last of each sitting, for 30 days
  keepWeekly: true,                  // then the last of each week (false: none older than that)
  perDocumentBytes: 20 * 1024 * 1024,   // compressed, per document
  totalBytes: 200 * 1024 * 1024,        // compressed, every document in this browser (and at most half the free room)
  maxVersions: Infinity              // per document; automatic versions over it go first
});

const weekOf = t => { const d = new Date(t); const day = (d.getUTCDay() + 6) % 7; return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * 864e5) / 864e5); };

/**
 * Which versions of one document pruning removes. Never named, saved, set-aside, or restored versions, nor the newest.
 * Automatic ones are thinned by age (all from `keepAllHours`; the last of each sitting until `keepSittingsDays`; then
 * the last of each week), then removed oldest first while the document is over `perDocumentBytes` or `maxVersions`.
 * @param {Array<{ id, at, kind, name?, sitting?, stored? }>} infos  One document's versions, any order.
 * @returns {{ remove: string[], over: boolean }}  `over`: still over its room with nothing left to remove.
 */
export function prunePlan(infos, { now = Date.now(), limits = {} } = {}) {
  const L = { ...DEFAULT_LIMITS, ...limits };
  const list = [...infos].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (b.n || 0) - (a.n || 0));   // newest first
  const newest = list[0]?.id;
  const keep = new Set(list.filter(v => !prunable(v) || v.id === newest).map(v => v.id));
  const remove = new Set();
  const seenSitting = new Set(), seenWeek = new Set();
  for (const v of list) {
    if (keep.has(v.id)) { if (v.sitting != null) seenSitting.add(v.sitting); continue; }
    const age = now - Date.parse(v.at);
    if (age <= L.keepAllHours * 3600e3) continue;
    if (age <= L.keepSittingsDays * 864e5) {
      const s = v.sitting ?? v.id;
      if (seenSitting.has(s)) remove.add(v.id); else seenSitting.add(s);
      continue;
    }
    const w = weekOf(Date.parse(v.at));
    if (!L.keepWeekly || seenWeek.has(w)) remove.add(v.id); else seenWeek.add(w);
  }
  // Room: the oldest automatic versions go first.
  let bytes = list.reduce((n, v) => n + (remove.has(v.id) ? 0 : v.stored || 0), 0);
  let count = list.length - remove.size;
  for (let i = list.length - 1; i >= 0 && (bytes > L.perDocumentBytes || count > L.maxVersions); i--) {
    const v = list[i];
    if (keep.has(v.id) || remove.has(v.id)) continue;
    remove.add(v.id); bytes -= v.stored || 0; count--;
  }
  return { remove: [...remove], over: bytes > L.perDocumentBytes };
}

/**
 * Across every document in this browser: which automatic versions to remove, oldest first, to bring the total under
 * `totalBytes`. Each document's newest, and every version pruning never removes, stay.
 * @param {Array<{ id, doc, at, kind, name?, stored? }>} all
 */
export function pruneTotal(all, totalBytes) {
  let bytes = all.reduce((n, v) => n + (v.stored || 0), 0);
  if (bytes <= totalBytes) return { remove: [], over: false };
  const newest = new Map();
  for (const v of all) { const c = newest.get(v.doc); if (!c || Date.parse(v.at) > Date.parse(c.at) || (v.at === c.at && (v.n || 0) > (c.n || 0))) newest.set(v.doc, v); }
  const keepIds = new Set([...newest.values()].map(v => v.id));
  const remove = [];
  for (const v of [...all].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (bytes <= totalBytes) break;
    if (!prunable(v) || keepIds.has(v.id)) continue;
    remove.push(v.id); bytes -= v.stored || 0;
  }
  return { remove, over: bytes > totalBytes };
}

// ---------- Compression ----------

async function pipe(bytes, stream) {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
const canCompress = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
/** Text to stored bytes: gzip where the browser has CompressionStream, else UTF-8. */
export async function pack(text, { compress = true } = {}) {
  const raw = new TextEncoder().encode(text);
  if (!compress || !canCompress()) return { enc: 'utf8', data: raw };
  return { enc: 'gzip', data: await pipe(raw, new CompressionStream('gzip')) };
}
export async function unpack(stored) {
  if (!stored) throw versionError('not-found', 'That version’s text is missing.');
  const data = stored.data instanceof Uint8Array ? stored.data : new Uint8Array(stored.data);
  const raw = stored.enc === 'gzip' ? await pipe(data, new DecompressionStream('gzip')) : data;
  return new TextDecoder().decode(raw);
}

// ---------- Key-value stores ----------

/**
 * A key-value store in memory, with the same shape as indexedDBStore: tables 'meta' (VersionInfo plus `doc`) and
 * 'text' (the stored bytes). For tests, and for a host that wants versions for this page's life only.
 */
export function memoryStore() {
  const tables = { meta: new Map(), text: new Map() };
  const t = name => { if (!tables[name]) throw new Error(`No table ${name}`); return tables[name]; };
  return {
    async get(table, key) { const v = t(table).get(key); return v === undefined ? undefined : structuredClone(v); },
    async put(table, key, value) { t(table).set(key, structuredClone(value)); },
    async delete(table, key) { t(table).delete(key); },
    async all(table) { return [...t(table).values()].map(v => structuredClone(v)); },
    tables
  };
}

/**
 * The same, on IndexedDB: one database (`name`), opened only when first used, so a page that never makes a version
 * makes no database. A failed write is thrown with code 'full' when the browser is out of room.
 */
export function indexedDBStore({ name = 'draft-inator-versions', idb = globalThis.indexedDB } = {}) {
  let opening = null;
  const open = () => opening || (opening = new Promise((ok, no) => {
    if (!idb) { no(versionError('forbidden', 'This browser can’t keep versions (no IndexedDB).')); return; }
    const req = idb.open(name, 1);
    req.onupgradeneeded = () => { const db = req.result; for (const s of ['meta', 'text']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => no(versionError('forbidden', 'This browser won’t keep versions: ' + (req.error?.message || 'storage is off') + '.'));
    req.onblocked = () => no(versionError('forbidden', 'Versions are open in an older tab: close it and try again.'));
  }).catch(e => { opening = null; throw e; }));
  const run = async (table, mode, fn) => {
    const db = await open();
    return new Promise((ok, no) => {
      let tx;
      try { tx = db.transaction(table, mode); } catch (e) { no(e); return; }
      const req = fn(tx.objectStore(table));
      tx.oncomplete = () => ok(req?.result);
      const fail = () => { const e = tx.error || req?.error; no(e?.name === 'QuotaExceededError' ? versionError('full', 'Browser storage is full.') : e); };
      tx.onerror = fail; tx.onabort = fail;
    });
  };
  return {
    get: (table, key) => run(table, 'readonly', s => s.get(key)),
    put: (table, key, value) => run(table, 'readwrite', s => s.put(value, key)),
    delete: (table, key) => run(table, 'readwrite', s => s.delete(key)),
    all: table => run(table, 'readonly', s => s.getAll())
  };
}

// ---------- The browser store ----------

const PUBLIC = ['id', 'at', 'kind', 'reason', 'name', 'base', 'restoredFrom', 'actor', 'sitting', 'words', 'size', 'added', 'removed', 'spacing', 'removable', 'whyNot', 'sent'];
const info = m => Object.fromEntries(PUBLIC.filter(k => m[k] !== undefined).map(k => [k, m[k]]));
const newId = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));

/**
 * Versions kept in this browser, for one document. The storage interface (list, read, add, rename, remove,
 * subscribe), plus clear() for the host (on signing out, say) and `limits`.
 *
 * @param {object} options
 * @param {string} options.key  The document, as the host names it. It may include the person (cms.inator's is
 *   person, collection, and slug), so two people on one computer don't see each other's versions.
 * @param {Partial<typeof DEFAULT_LIMITS>} [options.limits]  Override any limit.
 * @param {object} [options.kv]  The key-value store (default: indexedDBStore()). Tests pass memoryStore().
 * @param {() => number} [options.now]
 * @param {boolean} [options.compress]  Default true (where the browser can).
 * @param {boolean} [options.broadcast]  Tell other tabs of this document about new versions (default true where
 *   BroadcastChannel exists).
 */
export function createBrowserVersions({ key, limits = {}, kv, now = () => Date.now(), compress = true, broadcast = true } = {}) {
  if (typeof key !== 'string' || !key) throw new TypeError('createBrowserVersions({ key }): key must be a non-empty string.');
  const db = kv || indexedDBStore();
  const L = { ...DEFAULT_LIMITS, ...limits };
  const listeners = new Set();
  const channel = broadcast && typeof BroadcastChannel === 'function' ? new BroadcastChannel('draft-inator-versions:' + key) : null;
  channel?.unref?.();   // Node: an open channel mustn't keep the process alive
  if (channel) channel.onmessage = e => { if (e.data?.type === 'added') for (const fn of listeners) fn(e.data.version); };
  let tail = Promise.resolve();
  const enqueue = task => { const r = tail.then(task); tail = r.catch(() => {}); return r; };
  const mine = async () => (await db.all('meta')).filter(m => m.doc === key);
  // Newest first by the time each text was captured (`at`), then by the order added: a retried older text keeps its place.
  const sorted = list => list.sort((a, b) => timeOf(b.at) - timeOf(a.at) || (b.n || 0) - (a.n || 0));
  async function getMine(id) {
    const m = await db.get('meta', id);
    if (!m || m.doc !== key) throw versionError('not-found', 'That version is no longer here.');
    return m;
  }
  async function room() {
    let total = L.totalBytes;
    try {
      const est = await globalThis.navigator?.storage?.estimate?.();
      if (est && est.quota) total = Math.min(total, Math.max(0, (est.quota - (est.usage || 0)) / 2) + (await db.all('meta')).reduce((n, m) => n + (m.stored || 0), 0));
    } catch { /* no estimate: the limit alone */ }
    return total;
  }
  async function prune() {
    const plan = prunePlan(await mine(), { now: now(), limits: L });
    for (const id of plan.remove) { await db.delete('meta', id); await db.delete('text', id); }
    const all = await db.all('meta');
    const total = pruneTotal(all, await room());
    for (const id of total.remove) { await db.delete('meta', id); await db.delete('text', id); }
    return plan.over || total.over;
  }
  const store = {
    where: 'this browser',
    limits: L,
    key,
    /** Newest first. `before`: an id; only versions older than it. */
    async list({ before, limit = 50 } = {}) {
      let all = sorted(await mine());
      if (before) { const i = all.findIndex(m => m.id === before); all = i < 0 ? [] : all.slice(i + 1); }
      return { items: all.slice(0, limit).map(info), more: all.length > limit };
    },
    async read(id) {
      const m = await getMine(id);
      return { ...info(m), text: await unpack(await db.get('text', id)) };
    },
    /**
     * Add a version. Identical text to the version just before it makes none (a saved or set-aside one marks that
     * version instead, when it was automatic); a restored one always does. Never conflicts: if the newest isn't
     * `base`, it comes back as `newer`. An automatic version over the room left is refused with code 'full'; Save
     * still tries. `at`: when the editor captured the text (ISO; default now), so a retried older text takes its place
     * in time, not the top of the list. `key`: an idempotency key; a second add with a key already here returns that
     * version (`duplicate: true`) and adds nothing. `age` (milliseconds from capture to this send) is for stores shared
     * between computers, whose clocks differ; this store has one clock, so it keeps `at`, and uses `age` only when
     * `at` is missing.
     * @returns {Promise<{ version: object, newer: object | null, unchanged?: boolean, duplicate?: boolean, full?: boolean }>}
     */
    add({ text, kind = 'auto', reason, name, base, restoredFrom, sitting, actor = null, at, age, key: idem } = {}) {
      return enqueue(async () => {
        if (typeof text !== 'string') throw new TypeError('add({ text }): text must be a string.');
        if (!VERSION_KINDS.includes(kind)) throw new TypeError(`add({ kind }): one of ${VERSION_KINDS.join(', ')}.`);
        const list = sorted(await mine());
        if (idem != null) {
          const seen = list.find(m => m.key === String(idem));
          if (seen) return { version: info(seen), newer: null, unchanged: true, duplicate: true };
        }
        const when = new Date(Number.isFinite(Date.parse(at)) ? Date.parse(at) : now() - (Number.isFinite(age) && age > 0 ? age : 0)).toISOString();
        const latest = list[0] || null;
        const newer = latest && base !== undefined && base !== null && latest.id !== base ? info(latest) : null;
        // The version just before this one in time (the newest, unless this text was captured earlier and retried).
        const prior = list.find(m => timeOf(m.at) <= timeOf(when)) || null;
        const hash = textHash(text);
        let previous = null;
        if (prior) previous = await unpack(await db.get('text', prior.id)).catch(() => null);
        if (prior && kind !== 'restored' && prior.hash === hash && previous === text) {
          if (kind === 'auto') return { version: info(prior), newer: null, unchanged: true };
          // A writer's version of the text the newest already holds marks that one (saved, set aside, or named),
          // unless both have names and they differ: then it is a second version, with its own name.
          if (!name || !prior.name || prior.name === name) {
            const m = { ...prior };
            if (prior.kind === 'auto') { m.kind = kind; m.reason = reason || m.reason; }
            if (name) m.name = String(name);
            if (idem != null) m.key = String(idem);
            await db.put('meta', m.id, m);
            return { version: info(m), newer: null, unchanged: true };
          }
        }
        const stored = await pack(text, { compress });
        const delta = wordDelta(previous ?? '', text);
        const m = {
          id: newId(), doc: key, n: list.reduce((n, v) => Math.max(n, v.n || 0), 0) + 1, at: when, kind, reason: reason || (kind === 'saved' ? 'save' : kind === 'restored' ? 'restore' : kind === 'set-aside' ? 'recovered' : 'pause'),
          ...(name ? { name: String(name) } : {}), base: base ?? prior?.id ?? null, ...(restoredFrom ? { restoredFrom } : {}),
          actor, sitting: sitting ?? null, words: countWords(text), size: text.length, added: delta.added, removed: delta.removed,
          ...(delta.spacing ? { spacing: true } : {}), removable: true, hash, stored: stored.data.byteLength,
          ...(idem != null ? { key: String(idem) } : {})
        };
        if (kind === 'auto') {
          const mineBytes = list.reduce((n, v) => n + (v.stored || 0), 0) + m.stored;
          if (mineBytes > L.perDocumentBytes) {
            const plan = prunePlan([...list, m], { now: now(), limits: L });
            if (plan.over) throw versionError('full', 'Versions aren’t being kept: this document has used its room in this browser.');
          }
        }
        await db.put('text', m.id, stored);
        await db.put('meta', m.id, m);
        const full = await prune().catch(() => false);
        const version = info(m);
        for (const fn of listeners) { try { fn(version, { local: true }); } catch { /* a listener's failure isn't the store's */ } }
        try { channel?.postMessage({ type: 'added', version }); } catch { /* another tab will see it on its next list */ }
        return { version, newer, ...(full ? { full: true } : {}) };
      });
    },
    rename(id, name) {
      return enqueue(async () => {
        const m = await getMine(id);
        const next = { ...m };
        if (name && String(name).trim()) next.name = String(name).trim(); else delete next.name;
        await db.put('meta', id, next);
        return info(next);
      });
    },
    remove(id) {
      return enqueue(async () => { await getMine(id); await db.delete('meta', id); await db.delete('text', id); });
    },
    /** fn(VersionInfo) when a version is added here or in another tab; returns a function that stops it. */
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /**
     * Remove this document's versions; with `prefix`, every document whose key starts with it (all of one person's,
     * on signing out). Returns how many were removed.
     */
    clear({ prefix } = {}) {
      return enqueue(async () => {
        const all = await db.all('meta');
        const gone = all.filter(m => (prefix != null ? String(m.doc).startsWith(prefix) : m.doc === key));
        for (const m of gone) { await db.delete('meta', m.id); await db.delete('text', m.id); }
        return gone.length;
      });
    },
    close() { listeners.clear(); try { channel?.close(); } catch { /* closed */ } }
  };
  return store;
}

// ---------- Sending versions to a store ----------

/** "in this browser", or "on the site" (a store's `where`, in a sentence). */
export const inWhere = where => (!where ? 'in the store' : /^this\b/.test(where) ? 'in ' + where : 'on ' + where);
/**
 * What the status line says when a store throws: in the store's own words for where (`where`: "this browser", "the
 * site"), never claiming browser storage for a server. The outbox is in memory, so an offline version is kept in this
 * tab, not this browser.
 */
export function troubleText(e, where) {
  const w = where || 'the store';
  if (e?.code === 'full') return `Versions aren’t being kept: there’s no room left ${inWhere(w)}.`;
  if (e?.code === 'forbidden') return 'Versions aren’t being kept: ' + (e.message || 'not allowed') + (/[.!?]$/.test(e.message || '') ? '' : '.');
  if (e?.code === 'offline') return `Can’t reach ${w}: versions are kept in this tab until you’re back online.`;
  if (e?.willRetry) return `Version not sent yet (${String(e.message || e).replace(/[.!?]$/, '')}): it’s kept in this tab and will be tried again.`;
  return 'Version not kept: ' + (e?.message || e);
}
const timeOf = iso => { const t = Date.parse(iso); return Number.isFinite(t) ? t : -Infinity; };

/** Errors that refuse a version for good: sending it again unchanged would get the same answer. */
export const FINAL_ERRORS = Object.freeze(['forbidden', 'full', 'not-found', 'conflict']);
/**
 * Sending again after a failure that may pass (a plain Error, a server's 500): how many such failures before the
 * version is given up, and the wait before each retry (the last repeats). `offline` isn't counted: it waits for the network, however long.
 */
export const RETRY = Object.freeze({ tries: 6, waits: Object.freeze([5_000, 15_000, 60_000, 120_000, 300_000]) });

/**
 * The editor's side of the storage interface, apart from the page so it can be tested with a fake clock and an
 * in-memory store: one add at a time, in order; which version is the newest this window knows (`latest`); the outbox;
 * and what to do after `offline` and `forbidden`.
 *
 * - Each version is captured once, when the editor asks for it: its text, the time (`at`), an idempotency key
 *   (`key`), and its sitting. Its `base` is the newest version this window knew when it was first sent. A retry sends
 *   all of these unchanged, so a store can ignore a second copy (the first arrived, the answer was lost), and a retried
 *   text keeps its place in time. Each send also carries `age`, the milliseconds from capture to this send, so a
 *   store shared between computers can time the version by its own clock (its now minus `age`) without trusting
 *   this computer's.
 * - The store's `at` is authoritative: whether a version became `latest` (`moved`), and every later comparison
 *   (`heard`), use the times the store returned, never this computer's clock.
 * - `offline`: the version waits in the outbox (in memory, in this tab: closing the tab loses it), and is sent again
 *   on `retry()` (the editor calls it on `online`) and before the next version. A retried text older than `latest`
 *   doesn't become `latest`.
 * - A failure that may pass (a plain Error, a server's 500: any code but `offline` and FINAL_ERRORS): the version
 *   stays in the outbox too, the error is thrown with `willRetry: true`, and it is tried again after a wait
 *   (RETRY.waits), on `retry()`, and before the next version. After RETRY.tries tries it is given up, and
 *   `onGiveUp(error, entry)` is called once for it.
 * - A final refusal (FINAL_ERRORS) of a version waiting in the outbox drops it; `onGiveUp` says so (`forbidden` is
 *   said by `onPause` instead). A final refusal on a first send is thrown to the caller, which says it.
 * - `forbidden`: automatic versions stop for the rest of the sitting (`paused`); Save's versions are still tried, and
 *   one that succeeds ends the pause. `onPause(error)` is called once.
 * - `adopt(info, text)`: a merge with a version was accepted: it becomes `latest`.
 * - `heard(info)`: a version added elsewhere (the store's `subscribe`). If its text is the text this window has (the
 *   newest version's, or what's in the pane now), as when a body-only host adds a version for its own details, it
 *   becomes `latest`. Otherwise it is another branch: `onElsewhere(info)` is called and `latest` stays.
 *
 * @param {object} p
 * @param {object} p.store  The storage interface.
 * @param {() => string} [p.getText]  The text in the pane now.
 * @param {() => string | null} [p.sitting]
 * @param {() => number} [p.now]
 * @param {() => string} [p.newKey]
 * @param {(r: object, entry: object) => void} [p.onAdded]  After every add the store took (`r.moved`: it became latest).
 * @param {(error: Error) => void} [p.onPause]
 * @param {(info: object) => void} [p.onElsewhere]
 * @param {(error: Error, entry: object) => void} [p.onGiveUp]  A waiting version was given up (tries spent, or refused for good).
 * @param {{ tries: number, waits: number[] }} [p.retry]  RETRY by default.
 * @param {Function} [p.setTimer]
 * @param {Function} [p.clearTimer]
 */
export function versionSender({ store, getText = () => null, sitting = () => null, now = () => Date.now(), newKey = newId, onAdded = () => {}, onPause = () => {}, onElsewhere = () => {}, onGiveUp = () => {}, retry = RETRY, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const latest = { id: null, text: null, info: null, at: -Infinity };
  const outbox = [];
  let pausedIn = undefined;   // the sitting automatic versions stopped in, or undefined
  let timer = null;           // the next automatic retry after a failure that may pass
  let tail = Promise.resolve();
  const enqueue = task => { const r = tail.then(task); tail = r.catch(() => {}); return r; };
  const paused = () => pausedIn !== undefined && pausedIn === sitting();
  const setLatest = (info, text, at = timeOf(info.at)) => { latest.id = info.id; latest.info = info; latest.text = text; latest.at = at; };
  const isFinal = e => FINAL_ERRORS.includes(e?.code);
  const mayPass = e => e?.code !== 'offline' && !isFinal(e);
  const tell = (fn, ...a) => { try { fn(...a); } catch { /* the editor's trouble isn't the store's */ } };
  const mark = e => { try { if (e && typeof e === 'object') e.willRetry = true; } catch { /* a frozen error: said as it is */ } return e; };

  async function send(entry) {
    const { text, kind, reason, name, restoredFrom } = entry.fields;
    const r = await store.add({
      text, kind, reason, ...(name ? { name } : {}), ...(restoredFrom ? { restoredFrom } : {}),
      base: entry.base, at: entry.at, age: Math.max(0, now() - entry.captured), key: entry.key, sitting: entry.sitting
    });
    // The store's time, not this computer's: a store shared between computers may time it by its own clock.
    const stored = timeOf(r.version?.at);
    const t = Number.isFinite(stored) ? stored : timeOf(entry.at);
    const moved = t >= latest.at || r.version.id === latest.id;
    if (moved) setLatest(r.version, text, t);
    if (kind !== 'auto') pausedIn = undefined;   // a version Save made got through: access is back
    const out = { ...r, moved };
    tell(onAdded, out, entry);
    return out;
  }
  function pause(e, entry) {
    if (e?.code === 'forbidden' && pausedIn === undefined) { pausedIn = entry.sitting; tell(onPause, e); }
  }
  // Try the outbox again after a wait that grows with the head's tries.
  function schedule() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    const head = outbox[0];
    if (!head || !head.lastError) return;   // offline waits for `online`, or the next version
    const waits = retry.waits || [];
    const wait = waits[Math.min(Math.max(head.tries - 1, 0), waits.length - 1)] ?? 0;
    timer = setTimer(() => { timer = null; enqueue(drain).catch(() => {}); }, wait);
    timer?.unref?.();   // Node: a pending retry mustn't keep the process alive
  }
  // A version that failed on a first send: final refusals are thrown as they are; anything else waits in the outbox.
  function trouble(e, entry) {
    pause(e, entry);
    if (!isFinal(e)) {
      if (!outbox.includes(entry)) outbox.push(entry);
      entry.waiting = true;
      entry.lastError = mayPass(e) ? e : null;
      if (mayPass(e)) {
        entry.tries = (entry.tries || 0) + 1;   // offline isn't counted: it waits for the network
        if (entry.tries >= retry.tries) return giveUp(e, entry, true);
        mark(e); schedule();
      }
    }
    throw e;
  }
  function giveUp(e, entry, thrown = false) {
    const i = outbox.indexOf(entry);
    if (i >= 0) outbox.splice(i, 1);
    entry.waiting = false; entry.givenUp = true;
    if (thrown) throw e;   // the caller is told; nothing more to say
    if (e?.code !== 'forbidden') tell(onGiveUp, e, entry);   // forbidden: onPause said it
  }
  // The outbox first, oldest first, each as it was captured. Stops at the first that is still offline, or still
  // failing in a way that may pass (it keeps its place, so nothing is sent out of order).
  async function drain() {
    while (outbox.length) {
      const entry = outbox[0];
      if (entry.fields.kind === 'auto' && paused()) return 'paused';
      try { await send(entry); outbox.shift(); entry.waiting = false; entry.lastError = null; }
      catch (e) {
        if (e?.code === 'offline') { entry.lastError = null; schedule(); return 'offline'; }
        pause(e, entry);
        if (isFinal(e)) { giveUp(e, entry); continue; }   // refused for good: said once, not retried
        entry.lastError = e;
        entry.tries = (entry.tries || 0) + 1;
        if (entry.tries >= retry.tries) { giveUp(e, entry); continue; }
        schedule();
        return 'waiting';
      }
    }
    schedule();
    return 'done';
  }

  return {
    latest,
    outbox,
    get paused() { return paused(); },
    /** The newest version in the store, as this window starts. */
    start() {
      return enqueue(async () => {
        const top = (await store.list({ limit: 1 })).items[0];
        if (top) setLatest(top, (await store.read(top.id)).text);
      });
    },
    /**
     * Add a version: fields { text, kind, reason, name?, restoredFrom? }. Resolves to the store's answer plus `moved`;
     * an automatic version while paused resolves to { skipped: 'forbidden' } without calling the store.
     */
    add(fields) {
      const captured = now();
      const entry = { fields: { ...fields }, captured, at: new Date(captured).toISOString(), key: newKey(), sitting: sitting() ?? null, tries: 0 };
      return enqueue(async () => {
        if (fields.kind === 'auto' && paused()) return { skipped: 'forbidden' };
        entry.base = latest.id;   // the newest this window knows as it asks: kept on every retry
        const before = await drain();
        if (before === 'offline' || before === 'waiting') {   // waits behind them
          outbox.push(entry); entry.waiting = true;
          const e = before === 'offline' ? versionError('offline', 'Still offline.') : mark(new Error(outbox[0].lastError?.message || 'An earlier version is still waiting to be sent'));
          throw e;
        }
        try { return await send(entry); } catch (e) { return trouble(e, entry); }
      });
    },
    /** Send the outbox again (on `online`). */
    retry() { return enqueue(drain); },
    /**
     * A version added elsewhere (the store's subscribe). Resolves to whether it became `latest`. Its time is compared
     * with `latest.at`, which is always the store's time too.
     */
    heard(info) {
      return enqueue(async () => {
        if (!info?.id || info.id === latest.id) return false;
        if (timeOf(info.at) < latest.at) return false;
        let text;
        try { text = (await store.read(info.id)).text; } catch { return false; }
        if (text === latest.text || text === getText()) { setLatest(info, text); return true; }
        try { onElsewhere(info); } catch { /* as above */ }
        return false;
      });
    },
    /**
     * The text now descends from this version (a merge with it was accepted): it becomes the newest this window
     * knows, so the next version names it as `base`.
     */
    adopt(info, text) {
      return enqueue(async () => { if (info?.id) setLatest(info, text); });
    },
    /** Wait for every add asked for so far. */
    settled: () => tail,
    /** Stop the automatic retry (the page is going away). */
    stop() { if (timer !== null) clearTimer(timer); timer = null; }
  };
}

// ---------- Set aside: a kept draft becomes a version ----------

/** How long Set aside waits for the store before saying it is still waiting (ms). */
export const SET_ASIDE_SLOW = 3000;

/**
 * Set aside the recovery banner's kept draft as a version, and always answer. The version waits its turn behind
 * any earlier ones (one add at a time, versionSender), and an earlier one can be slow, or waiting in the outbox to be
 * tried again; so Set aside never waits silently behind them:
 * - at once, `busy('Setting aside…')`;
 * - when the store takes it, `forget()` (the kept copy), then `done(message, { ok: true })`;
 * - a final refusal: `done('Not set aside: …', { ok: false })`; the kept copy stays;
 * - a failure that may pass, or offline (the version stays in the outbox and is tried again): `done` says it will be
 *   kept when the earlier version is sent, the kept copy stays, and `sent()` (the editor calls it from the sender's
 *   `onAdded`) or `gaveUp(error)` (from `onGiveUp`) ends it with `say`;
 * - no answer after `slow` ms: `done` says it is still waiting, and the answer, when it comes, is said with `say`.
 * Every outcome is said once. Returns { done: Promise (settles when the outcome is known), sent(), gaveUp(e) }.
 *
 * @param {object} p
 * @param {() => Promise<object>} p.add  Adds the set-aside version (makeVersion).
 * @param {() => void} p.forget  Forgets the kept copy.
 * @param {(msg: string) => void} p.busy  Shown at once, while waiting.
 * @param {(msg: string, r: { ok: boolean | null }) => void} p.done  The first answer (closes the banner).
 * @param {(msg: string) => void} p.say  A later answer, after `done`.
 * @param {(e: Error) => string} [p.trouble]  The words for an error (troubleText).
 * @param {string} [p.kept]  The success message.
 */
export function setAsideKept({ add, forget, busy, done, say, trouble = e => troubleText(e), kept = 'Set aside as a version.', slow = SET_ASIDE_SLOW, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let answered = false, finished = false, waiting = false;
  const safe = (fn, ...a) => { try { fn(...a); } catch { /* the page's trouble isn't the version's */ } };
  const answer = (msg, ok) => { if (answered) safe(say, msg); else { answered = true; safe(done, msg, { ok }); } };
  const finish = (msg, ok) => {
    if (finished) return; finished = true; clearTimer(timer);
    if (ok) safe(forget);
    answer(msg, ok);
  };
  safe(busy, 'Setting aside…');
  const timer = setTimer(() => {
    if (finished || answered) return;
    answer('Still setting aside: an earlier version is still being kept, and this one follows it. Your kept changes stay in this browser until it is kept.', null);
  }, slow);
  timer?.unref?.();
  const result = Promise.resolve().then(add).then(
    () => finish(kept, true),
    e => {
      if (e?.willRetry || e?.code === 'offline') {   // waiting in the outbox: sent() or gaveUp() ends it
        waiting = true; clearTimer(timer);
        answer(`Set aside, but not kept yet: ${trouble(e)} It will be kept when the earlier version is sent; your kept changes stay in this browser until then.`, null);
        return;
      }
      finish(`Not set aside: ${trouble(e)} Your kept changes stay in this browser.`, false);
    });
  return {
    done: result,
    sent() { if (waiting || !finished) finish(kept, true); },
    gaveUp(e) { finish(`Not set aside: ${trouble(e)} Your kept changes stay in this browser.`, false); }
  };
}

// ---------- Automatic versions: when ----------

/** When automatic versions are made (the proposal's defaults, to tune with use; each an option: `versions.timing`). */
export const AUTO_TIMING = Object.freeze({
  pause: 30_000,          // typing stops this long…
  minWords: 20,           // …and the text differs from the last version by this many words…
  minWork: 120_000,       // …or this much time was spent changing it
  every: 300_000,         // at most one every this long while the text keeps changing
  sittingGap: SITTING_GAP,
  bigPaste: 200           // a paste or drop of this many words is a big change
});

/**
 * The timing of automatic versions, apart from the page so it can be tested with a fake clock. The editor tells it
 * of changes, leaving, and versions made; it calls `make(reason)` when a version is due. `read()` is the text now.
 * Sittings: `sitting()` is the current one; a change after `sittingGap` of quiet starts a new one, and (if the text
 * then differs from the last version) `make('sitting', textBefore)` keeps the text as it was first.
 */
export function autoVersions({ read, make, timing = {}, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, newSitting = newId }) {
  const T = { ...AUTO_TIMING, ...timing };
  let lastText = null, lastAt = now(), lastChange = null, work = 0, dirtySince = null, timer = null;
  let sitting = newSitting(), known = null;
  const due = () => {
    const text = read();
    if (text === lastText) return null;
    const d = wordDelta(lastText ?? '', text);
    return { text, words: d.added + d.removed };
  };
  function onPause() {
    timer = null;
    const d = due();
    if (d && (d.words >= T.minWords || work >= T.minWork)) make('pause');
  }
  const api = {
    /** The text as loaded, or of the newest version: what "changed" is measured from. */
    baseline(text) { lastText = text; known = text; },
    /** A version was made (by any route) with this text. */
    made(text) { lastText = text; lastAt = now(); work = 0; dirtySince = null; },
    sitting: () => sitting,
    /** The text changed. `before`: the text just before (for a new sitting's first version). */
    changed(before) {
      const t = now();
      if (lastChange != null && t - lastChange >= T.sittingGap) {
        sitting = newSitting();
        if (before != null && before !== lastText) make('sitting', before);
      }
      if (lastChange != null && t - lastChange < T.pause) work += t - lastChange;
      lastChange = t;
      if (read() === lastText) { dirtySince = null; clearTimer(timer); timer = null; return; }
      if (dirtySince == null) dirtySince = t;
      clearTimer(timer);
      timer = setTimer(onPause, T.pause);
      if (t - Math.max(dirtySince, lastAt) >= T.every) { clearTimer(timer); timer = null; make('timer'); }
    },
    /** The page is being left: a version now, if the text changed. */
    leave() { clearTimer(timer); timer = null; if (due()) make('leave'); },
    /** Whether the text differs from the last version. */
    dirty: () => read() !== lastText,
    /** Whether a paste or drop of `text` is big enough for versions before and after it. */
    isBig: text => countWords(text) >= T.bigPaste,
    stop() { clearTimer(timer); timer = null; },
    get timing() { return { ...T }; },
    get known() { return known; }
  };
  return api;
}

// ---------- Restore ----------

/**
 * What Restore does, in order: keep the current text as a version first (unless it already is the newest), replace
 * the text with the chosen version's as one change (one Undo step), and add a restored version.
 * @param {{ current: string, latest: { id, text } | null, chosen: { id, text } }} p
 * @returns {Array<{ add: object } | { replace: { start: number, end: number, text: string } }>}
 */
export function planRestore({ current, latest, chosen }) {
  const steps = [];
  if (!latest || latest.text !== current) steps.push({ add: { text: current, kind: 'auto', reason: 'restore' } });
  steps.push({ replace: { start: 0, end: current.length, text: chosen.text } });
  steps.push({ add: { text: chosen.text, kind: 'restored', reason: 'restore', restoredFrom: chosen.id } });
  return steps;
}

/** Apply a replace step to a text (for tests, and to check what the pane will hold). */
export const applyReplace = (text, r) => text.slice(0, r.start) + r.text + text.slice(r.end);

// ---------- The comparison, word by word ----------

/** Bounds, so a comparison never freezes the page; over them it is simplified and says so. */
export const COMPARE_LIMITS = Object.freeze({ maxCharacters: 2_000_000, maxWork: 2_000_000 });

const paragraphs = text => (text ? text.split(/\n[ \t\r]*\n+/).filter(p => p.length) : []);
// Tokens inside a paragraph: words (the desk's WORD), runs of spaces, and single other characters (punctuation,
// symbols), so a changed comma shows as a changed comma.
const TOKEN = new RegExp(WORD.source + '|\\s+|.', 'gsu');
const tokensOf = text => text.match(TOKEN) || [];
const tokenKey = t => (/^\s+$/u.test(t) ? ' ' : t.normalize('NFC'));

function wordParts(before, after, budget) {
  const a = tokensOf(before), b = tokensOf(after);
  const pairs = myers(a.map(tokenKey), b.map(tokenKey), budget);
  if (!pairs) return null;
  const parts = [];
  const push = (type, text) => { if (!text) return; const last = parts[parts.length - 1]; if (last && last.type === type) last.text += text; else parts.push({ type, text }); };
  let i = 0, j = 0, added = 0, removed = 0;
  const flush = (ti, tj) => {
    const del = a.slice(i, ti), ins = b.slice(j, tj);
    removed += del.filter(isWord).length; added += ins.filter(isWord).length;
    push('del', del.join('')); push('ins', ins.join(''));
    i = ti; j = tj;
  };
  for (const [pi, pj] of pairs) { flush(pi, pj); push('same', b[pj]); i = pi + 1; j = pj + 1; }
  flush(a.length, b.length);
  // A change run: deletions and insertions with only spaces between them read as one ("−old words− +new words+").
  const merged = [];
  for (let k = 0; k < parts.length;) {
    if (parts[k].type === 'same') { merged.push({ ...parts[k] }); k++; continue; }
    let m = k, end = k, hasDel = false, hasIns = false;
    const run = [];
    while (m < parts.length) {
      const p = parts[m];
      if (p.type !== 'same') { run.push(p); hasDel ||= p.type === 'del'; hasIns ||= p.type === 'ins'; m++; end = m; }
      else if (/^\s+$/u.test(p.text) && m + 1 < parts.length && parts[m + 1].type !== 'same') { run.push(p); m++; }
      else break;
    }
    let del = '', ins = '';
    for (const p of run) {
      if (p.type === 'del') del += p.text; else if (p.type === 'ins') ins += p.text;
      else { if (hasDel) del += p.text; if (hasIns) ins += p.text; }
    }
    if (del) merged.push({ type: 'del', text: del });
    if (ins) merged.push({ type: 'ins', text: ins });
    k = end;
  }
  return { parts: merged, added, removed };
}

/**
 * What changed from `before` to `after`, for the Versions panel: paragraphs aligned first (a paragraph moved whole is
 * shown as moved), then words inside each changed paragraph.
 *
 * Blocks, in the order of `after` (deleted paragraphs where they stood):
 * - { type: 'same', text, spacing? } (spacing: only its spacing changed)
 * - { type: 'changed', parts: [{ type: 'same' | 'del' | 'ins', text }] }
 * - { type: 'del', text } and { type: 'ins', text }: a whole paragraph removed or added
 * - { type: 'moved', text, spacing? }: in `after` here; { type: 'moved-from', text }: where it was in `before`
 *
 * @returns {{ blocks, added, removed, changed: number, spacingOnly: boolean, identical: boolean, simplified: boolean }}
 */
export function compareVersions(before, after, { maxWork = COMPARE_LIMITS.maxWork } = {}) {
  before = String(before ?? ''); after = String(after ?? '');
  const result = { blocks: [], added: 0, removed: 0, changed: 0, spacingOnly: false, identical: before === after, simplified: false };
  if (result.identical) { if (after) result.blocks.push({ type: 'same', text: after }); return result; }
  let work = 0;
  const budget = { take: () => (work++ < maxWork) };
  const tooBig = before.length + after.length > COMPARE_LIMITS.maxCharacters;
  const A = paragraphs(before), B = paragraphs(after);
  const key = p => spaceless(p);
  let pairs = tooBig ? null : myers(A.map(key), B.map(key), budget);
  if (!pairs) {
    result.simplified = true;
    pairs = [];
  }
  const blocks = result.blocks;
  // Paragraphs removed whole and put back elsewhere are moves.
  const matchedA = new Set(pairs.map(p => p[0])), matchedB = new Set(pairs.map(p => p[1]));
  const loose = new Map();
  A.forEach((p, i) => { if (!matchedA.has(i) && key(p)) { const k = key(p); if (!loose.has(k)) loose.set(k, []); loose.get(k).push(i); } });
  const movedA = new Map(), movedB = new Map();
  B.forEach((p, j) => { if (matchedB.has(j)) return; const list = loose.get(key(p)); if (list?.length) { const i = list.shift(); movedA.set(i, j); movedB.set(j, i); } });
  let i = 0, j = 0;
  const gap = (ti, tj) => {
    const dels = [], inss = [];
    for (; i < ti; i++) if (movedA.has(i)) blocks.push({ type: 'moved-from', text: A[i] }); else dels.push(A[i]);
    for (; j < tj; j++) inss.push(j);
    // Pair a removed paragraph with an added one in the same place when they share enough words: a changed paragraph.
    let d = 0;
    for (const jj of inss) {
      if (movedB.has(jj)) { blocks.push({ type: 'moved', text: B[jj], ...(B[jj] !== A[movedB.get(jj)] ? { spacing: true } : {}) }); continue; }
      let k = d;
      while (k < dels.length && !similar(dels[k], B[jj])) k++;
      if (k < dels.length && !result.simplified) {
        for (; d < k; d++) { blocks.push({ type: 'del', text: dels[d] }); result.removed += countWords(dels[d]); }
        const w = wordParts(dels[d], B[jj], budget);
        if (w) { blocks.push({ type: 'changed', parts: w.parts }); result.added += w.added; result.removed += w.removed; d++; continue; }
        result.simplified = true;
      }
      blocks.push({ type: 'ins', text: B[jj] }); result.added += countWords(B[jj]);
    }
    for (; d < dels.length; d++) { blocks.push({ type: 'del', text: dels[d] }); result.removed += countWords(dels[d]); }
  };
  for (const [pi, pj] of pairs) {
    gap(pi, pj);
    blocks.push(A[pi] === B[pj] ? { type: 'same', text: B[pj] } : { type: 'same', text: B[pj], spacing: true });
    i = pi + 1; j = pj + 1;
  }
  gap(A.length, B.length);
  result.changed = blocks.filter(b => b.type !== 'same').length;
  result.spacingOnly = !result.changed;   // not identical, yet no paragraph changed: only spacing
  return result;
}

/**
 * The exact source, line by line, bounded (from diff.mjs's lineDiff): rows { kind: 'same' | 'add' | 'remove', line }.
 * Over `maxCells` the changed stretch is shown removed and added whole, and `simplified` says so.
 */
export function lineDiff(before, after, { maxCells = 400000 } = {}) {
  const oldLines = String(before).split('\n'), newLines = String(after).split('\n');
  let prefix = 0; while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++;
  let suffix = 0; while (suffix < oldLines.length - prefix && suffix < newLines.length - prefix && oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]) suffix++;
  const oldPart = oldLines.slice(prefix, oldLines.length - suffix), newPart = newLines.slice(prefix, newLines.length - suffix), rows = [];
  const push = (kind, line) => rows.push({ kind, line });
  oldLines.slice(0, prefix).forEach(line => push('same', line));
  let simplified = false;
  if ((oldPart.length + 1) * (newPart.length + 1) > maxCells) { simplified = true; oldPart.forEach(line => push('remove', line)); newPart.forEach(line => push('add', line)); }
  else {
    const width = newPart.length + 1, table = new Uint32Array((oldPart.length + 1) * width);
    for (let i = oldPart.length - 1; i >= 0; i--) for (let j = newPart.length - 1; j >= 0; j--) table[i * width + j] = oldPart[i] === newPart[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    let i = 0, j = 0;
    while (i < oldPart.length || j < newPart.length) {
      if (i < oldPart.length && j < newPart.length && oldPart[i] === newPart[j]) { push('same', oldPart[i]); i++; j++; }
      else if (i < oldPart.length && (j === newPart.length || table[(i + 1) * width + j] >= table[i * width + j + 1])) push('remove', oldPart[i++]);
      else push('add', newPart[j++]);
    }
  }
  oldLines.slice(oldLines.length - suffix).forEach(line => push('same', line));
  return { rows, added: rows.filter(r => r.kind === 'add').length, removed: rows.filter(r => r.kind === 'remove').length, simplified };
}

// ---------- Words for the list ----------

/** "Today, 14:02", "Yesterday, 09:10", or "3 Dec, 14:02" (with the year when it isn't this one). */
export function whenLabel(iso, { now = Date.now(), locale } = {}) {
  const d = new Date(iso), n = new Date(now);
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 864e5);
  if (diff === 0) return 'Today, ' + time;
  if (diff === 1) return 'Yesterday, ' + time;
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...(d.getFullYear() !== n.getFullYear() && { year: 'numeric' }) }) + ', ' + time;
}

/** "+420 words, −35", "only spacing changed", or "no change in words". */
export function changeLabel({ added = 0, removed = 0, spacing = false } = {}) {
  if (spacing && !added && !removed) return 'only spacing changed';
  if (!added && !removed) return 'no change in words';
  return [added && `+${added} word${added === 1 ? '' : 's'}`, removed && `−${removed}`].filter(Boolean).join(', ');
}
