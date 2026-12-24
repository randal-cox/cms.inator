/* cms.inator's local simulator: a whole site on this computer. The real app, with everything outside it simulated. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.js';
import { createContent } from '../server/content.js';
import { createActivity } from '../server/activity.js';
import { createNotes } from '../server/notes.js';
import { createKept } from '../server/kept.js';
import { createSuggestions } from '../server/suggestions.js';
import { createNotices } from '../server/notices.js';
import { createPeople } from '../server/people.js';
import { createAppToken, createRepository } from '../server/github.js';
import { createGroups, parseGroup } from '../content/groups.js';
import { readEntry } from '../content/entries.js';
import { buildSite } from '../site/build.js';
import { simulateGitHub } from './github.js';
import { simulateD1 } from './d1.js';
import { simulateMail, simulateProvider, simulatorPages } from './outside.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.xml': 'application/xml; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8' };

const ours = p => fileURLToPath(new URL('../../' + p, import.meta.url));
/** The editor's own files, at the addresses a site serves them from. */
export function withEditor(assets) {
  const folders = { '/cms/app/editor/': folderAssets(ours('src/editor')), '/cms/app/content/': folderAssets(ours('src/content')), '/cms/app/draft/': folderAssets(ours('vendor/draft-inator')), '/theme/': folderAssets(ours('src/site/public')) };
  return { fetch(request) {
    const url = new URL(request.url), at = Object.keys(folders).find(f => url.pathname.startsWith(f));
    return at ? folders[at].fetch(new Request(url.origin + '/' + url.pathname.slice(at.length), request)) : assets.fetch(request);
  } };
}

/** Serves a folder, as Cloudflare serves a built site's files. */
export function folderAssets(root) {
  root = path.resolve(root);
  return {
    async fetch(request) {
      const rel = decodeURIComponent(new URL(request.url).pathname);
      let file = path.join(root, rel);
      if (file !== root && !file.startsWith(root + path.sep)) return new Response('Not found', { status: 404 });
      if (fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()) {
        if (!rel.endsWith('/')) return new Response(null, { status: 307, headers: { location: encodeURI(rel) + '/' } });
        file = path.join(file, 'index.html');
      }
      if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
      return new Response(request.method === 'HEAD' ? null : fs.readFileSync(file), { headers: { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream' } });
    }
  };
}

/**
 * @param {{ origin?: string, groups: object, assets: object, now?: () => number, site?: object, files?: Record<string, string> }} o
 *   `groups`: definitions, by id. `site` (createSite) and `files` (its repository) turn on the CMS.
 */
export function simulateSite({ origin = 'http://localhost:4330', groups: defs, assets, now, site = null, files = {}, visitorOf = null, render = null, works, cite }) {
  // Roles are read from the site's own files, so publishing a change to one changes what people may do, as a new build would.
  let current = createGroups(defs);
  const groups = render ? new Proxy({}, { get: (_, key) => current[key] }) : current, db = simulateD1(), mail = simulateMail();
  const google = simulateProvider({ id: 'google', label: 'Google', origin, proves: e => e.endsWith('@gmail.com') });
  const github = simulateProvider({ id: 'github', label: 'GitHub', origin });
  const providers = [google, github];
  const hub = site && simulateGitHub({ ...site.repository, files, now, web: `${origin}/sim/github` });
  const repository = site && createRepository({ ...site.repository, fetch: hub.fetch, token: createAppToken({ ...hub.app, fetch: hub.fetch, now }) });
  // A real site's build writes this list; here it's read from the simulated repository as it stands.
  const index = async () => Object.keys(hub.commits.get(hub.branches.get(site.repository.base)).files).map(path => ({ path, at: site.entryAt(path) })).filter(x => x.at).map(({ path, at }) => ({ collection: at.collection.name, slug: at.slug, text: String(hub.file(path)) }));
  const content = site && createContent({ site, groups, repository, index, now, render, works, cite, origin, notes: createNotes({ db, now }), suggestions: createSuggestions({ db, now }), kept: createKept({ db, now }), activity: createActivity({ db, now }), notices: createNotices({ db, people: createPeople({ db, groups, now }), mailer: mail, origin, now }), authorEmail: id => `${id}@users.noreply.${new URL(origin).hostname}` });
  // The public site, built from the simulated repository whenever that changes, and once a minute for what's scheduled.
  let built = { key: null, files: new Map(), copies: new Map(), problems: [] };
  function build() {
    const head = hub.branches.get(site.repository.base), t = (now ?? Date.now)(), key = `${head} ${Math.floor(t / 60_000)}`;
    if (built.key === key) return built;
    const { files } = hub.commits.get(head), at = Object.keys(files).map(p => ({ path: p, at: site.entryAt(p) })).filter(x => x.at);
    try { current = createGroups(Object.fromEntries(at.filter(x => x.at.collection.folder === site.groupsFolder).map(x => [x.at.slug, parseGroup(x.at.slug, String(files[x.path]))]))); }
    catch (e) { console.error('The roles have a mistake, so the last good ones still hold:', e.message); }
    const made = buildSite({ site, groups: current, entries: at.map(x => ({ ...x.at, path: x.path, entry: readEntry(x.at.collection, String(files[x.path])) })), render, works, cite, now: t, origin, pictures: Object.keys(files) });
    [...made.problems, ...made.notes].forEach(p => console.error('Building the site:', p));
    return built = { key, ...made };
  }
  const pages = { fetch(request) {
    const { files, copies } = build(), url = new URL(request.url), p = decodeURIComponent(url.pathname), page = p.endsWith('/') ? p + 'index.html' : p, text = files.get(page);
    const answer = (body, status, type) => new Response(request.method === 'HEAD' ? null : body, { status, headers: { 'content-type': type } });
    if (text !== undefined) return answer(text, 200, TYPES[path.extname(page)]);
    if (copies.has(p)) return answer(hub.file(copies.get(p)), 200, TYPES[path.extname(p)] ?? 'application/octet-stream');
    if (files.has(p + '/index.html')) return new Response(null, { status: 307, headers: { location: encodeURI(p) + '/' } });
    return Promise.resolve(assets.fetch(request)).then(r => (r.status === 404 && !p.startsWith('/cms/app/') ? answer(files.get('/404.html'), 404, TYPES['.html']) : r));
  } };
  const app = createApp({ origin, groups, db, mailer: mail, providers, assets: site ? withEditor(render ? pages : assets) : assets, content, now, visitorOf });
  const sim = simulatorPages({ mail, providers, hub });
  async function fetch(request) {
    const { pathname } = new URL(request.url);
    if (render) build();   // roles first, so a change to one holds from the next request
    if (pathname.startsWith('/sim/')) return sim(request);
    const response = await app.fetch(request);
    if (pathname !== '/account/code' || !response.headers.get('content-type')?.startsWith('text/html')) return response;
    // Added here, not in the app: a way to the mailbox from the page that asks for the code.
    const text = (await response.text()).replace('</main>', '<p class="note">Simulator: <a href="/sim/mail" target="_blank">open the mailbox</a> (new tab)</p></main>');
    return new Response(text, response);
  }
  return { app, db, mail, hub, repository, content, google, github, groups, people: app.people, fetch };
}
