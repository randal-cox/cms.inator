/* cms.inator's local simulator: a whole site on this computer. The real app, with everything outside it simulated. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.js';
import { createContent } from '../server/content.js';
import { createAppToken, createRepository } from '../server/github.js';
import { createGroups } from '../content/groups.js';
import { simulateGitHub } from './github.js';
import { simulateD1 } from './d1.js';
import { simulateMail, simulateProvider, simulatorPages } from './outside.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8' };

const ours = p => fileURLToPath(new URL('../../' + p, import.meta.url));
/** The editor's own files, at the addresses a site serves them from. */
export function withEditor(assets) {
  const folders = { '/cms/app/editor/': folderAssets(ours('src/editor')), '/cms/app/content/': folderAssets(ours('src/content')), '/cms/app/draft/': folderAssets(ours('vendor/draft-inator')) };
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
export function simulateSite({ origin = 'http://localhost:4330', groups: defs, assets, now, site = null, files = {} }) {
  const groups = createGroups(defs), db = simulateD1(), mail = simulateMail();
  const google = simulateProvider({ id: 'google', label: 'Google', origin, proves: e => e.endsWith('@gmail.com') });
  const github = simulateProvider({ id: 'github', label: 'GitHub', origin });
  const providers = [google, github];
  const hub = site && simulateGitHub({ ...site.repository, files, now, web: `${origin}/sim/github` });
  const repository = site && createRepository({ ...site.repository, fetch: hub.fetch, token: createAppToken({ ...hub.app, fetch: hub.fetch, now }) });
  // A real site's build writes this list; here it's read from the simulated repository as it stands.
  const index = async () => Object.keys(hub.commits.get(hub.branches.get(site.repository.base)).files).map(path => ({ path, at: site.entryAt(path) })).filter(x => x.at).map(({ path, at }) => ({ collection: at.collection.name, slug: at.slug, text: hub.file(path) }));
  const content = site && createContent({ site, groups, repository, index, authorEmail: id => `${id}@users.noreply.${new URL(origin).hostname}` });
  const app = createApp({ origin, groups, db, mailer: mail, providers, assets: site ? withEditor(assets) : assets, content, now });
  const sim = simulatorPages({ mail, providers, hub });
  async function fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/sim/')) return sim(request);
    const response = await app.fetch(request);
    if (pathname !== '/account/code' || !response.headers.get('content-type')?.startsWith('text/html')) return response;
    // Added here, not in the app: a way to the mailbox from the page that asks for the code.
    const text = (await response.text()).replace('</main>', '<p class="note">Simulator: <a href="/sim/mail" target="_blank">open the mailbox</a> (new tab)</p></main>');
    return new Response(text, response);
  }
  return { app, db, mail, hub, repository, content, google, github, groups, people: app.people, fetch };
}
