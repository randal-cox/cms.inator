/* cms.inator's local simulator: a whole site on this computer. The real app, with everything outside it simulated. */
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { createGroups, parseGroup } from '../content/groups.js';
import { simulateD1 } from './d1.js';
import { simulateMail, simulateProvider, simulatorPages } from './outside.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8' };

/** Read content/groups/*.yml. */
export const readGroups = dir => Object.fromEntries(fs.readdirSync(dir).filter(f => f.endsWith('.yml')).sort().map(f => { const id = f.slice(0, -4); return [id, parseGroup(id, fs.readFileSync(path.join(dir, f), 'utf8'))]; }));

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

/** @param {{ origin?: string, groups: object, assets: object, now?: () => number }} o `groups`: definitions, by id. */
export function simulateSite({ origin = 'http://localhost:4330', groups: defs, assets, now }) {
  const groups = createGroups(defs), db = simulateD1(), mail = simulateMail();
  const google = simulateProvider({ id: 'google', label: 'Google', origin, proves: e => e.endsWith('@gmail.com') });
  const github = simulateProvider({ id: 'github', label: 'GitHub', origin });
  const providers = [google, github];
  const app = createApp({ origin, groups, db, mailer: mail, providers, assets, now });
  const sim = simulatorPages({ mail, providers });
  async function fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/sim/')) return sim(request);
    const response = await app.fetch(request);
    if (pathname !== '/account/code' || !response.headers.get('content-type')?.startsWith('text/html')) return response;
    // Added here, not in the app: a way to the mailbox from the page that asks for the code.
    const text = (await response.text()).replace('</main>', '<p class="note">Simulator: <a href="/sim/mail" target="_blank">open the mailbox</a> (new tab)</p></main>');
    return new Response(text, response);
  }
  return { app, db, mail, google, github, groups, people: app.people, fetch };
}
