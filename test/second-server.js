// Shared by tests of what happens when GitHub or the database fails, or answers late: the demo site, its people, and a second server on it.
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';
export async function start(...names) {
  const site = await startDemo({ origin: ORIGIN }), as = {}, json = r => ({ status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)), raw: r.text });
  for (const n of names) {
    const b = as[n] = newBrowser(site); await b.signIn(`${n}@example.org`); b.me = await b.whoami();
    b.open = async p => json(await b.get('/cms/api/entry/' + p));
    b.save = async (p, text, more = {}) => json(await b.put('/cms/api/entry/' + p, { text, sha: (await b.open(p)).sha ?? null, ...more }));
    b.act = async (p, action, more = {}) => json(await b.post(`/cms/api/entry/${p}/act`, null, { json: { action, sha: (await b.open(p)).sha, ...more } }));
    b.note = async (p, text) => json(await b.post(`/cms/api/entry/${p}/note`, null, { json: { text } }));
    b.api = async (p, body) => json(await b.post('/cms/api/entry/' + p, null, { json: body }));
  }
  return { site, hub: site.hub, as, json };
}
import { createContent } from '../src/server/content.js';
import { createNotes } from '../src/server/notes.js';
import { createActivity } from '../src/server/activity.js';
import { createSuggestions } from '../src/server/suggestions.js';
import { createKept } from '../src/server/kept.js';
import { createApp } from '../src/server/app.js';
import { createAppToken, createRepository } from '../src/server/github.js';
import { readSite } from '../tools/read-site.js';
const s = readSite('demo');
/** A second server on the same site, whose calls to GitHub and the database go through `hook` and `sql`. `index`: a stand-in for the last build's entries. */
export function second(site, { hook = () => null, sql = null, index = null } = {}) {
  const { hub } = site, now = Date.now, db = sql ? { ...site.db, prepare: q => { sql(q); return site.db.prepare(q); }, batch: b => site.db.batch(b) } : site.db;
  const live = async () => Object.entries(hub.commits.get(hub.branches.get('main')).files).flatMap(([p, text]) => { const at = s.site.entryAt(p); return at ? [{ collection: at.collection.name, slug: at.slug, text }] : []; });
  const repository = createRepository({ owner: 'example', repo: 'demo-site', token: createAppToken({ ...hub.app, fetch: hub.fetch }), wait: async () => {}, fetch: async (u, i = {}) => await hook(i.method ?? 'GET', decodeURIComponent(new URL(u).pathname.replace('/repos/example/demo-site', '')), i) ?? hub.fetch(u, i) });
  const content = createContent({ site: s.site, groups: site.groups, repository, index: index ?? live, now, authorEmail: () => 'x@example.org', notes: createNotes({ db, now }), suggestions: createSuggestions({ db, now }), kept: createKept({ db, now }), activity: createActivity({ db, now }) });
  return { content, repository, app: createApp({ origin: ORIGIN, groups: site.groups, db: site.db, mailer: site.mail, assets: { fetch: async () => new Response('x') }, content }) };
}
export const no = (status, message) => new Response(JSON.stringify({ message }), { status });
export const ask = (app, b, path, form) => app.fetch(new Request(new URL(path, ORIGIN), { method: form ? 'POST' : 'GET', headers: { origin: ORIGIN, cookie: [...b.jar].map(([k, v]) => `${k}=${v}`).join('; ') }, ...(form && { body: new URLSearchParams(form) }) }));
/** Do this the first time a call to GitHub matches. */
export const once = (re, f) => { let done = false; return async (m, p, i) => { if (!done && re.test(`${m} ${p}`)) { done = true; return f(m, p, i); } }; };
export const FERRY = { collection: 'articles', slug: 'night-ferry', path: 'content/articles/night-ferry.md' }, by = name => ({ name, email: 'x@example.org' });
