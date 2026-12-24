/* cms.inator: any site's folder, running on this computer with everything outside it simulated. Only for looking round and
   trying things: a deployed site has none of this. */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { folderAssets, simulateSite } from '../src/sim/site.js';
import { titleOf } from '../src/server/listing.js';
import { readSite, sourceFiles } from './read-site.js';

const same = (a, b) => (a === undefined || b === undefined ? a === b : Buffer.from(a).equals(Buffer.from(b)));

/**
 * @param {string} root  The site's folder.
 * @param {{ origin: string, keep?: boolean, statics?: string, render?: string, log?: (line: string) => void }} o  `keep`: write
 *   what's published to the site's files. `statics` and `render`: as for `cms-inator build`.
 * @returns the simulated site, and `people`: who can sign in, as [email, role's name].
 */
export async function startSite(root, { origin, keep = false, statics = 'site', render = 'site/cms/host.js', log = console.log }) {
  root = path.resolve(root);
  const { site: settings, groups, entries } = readSite(root), at = f => path.join(root, f);
  const files = Object.fromEntries(sourceFiles(root).map(f => [f, settings.media && f.startsWith(settings.media.folder + '/') ? fs.readFileSync(at(f)) : fs.readFileSync(at(f), 'utf8')]));
  const { options = {}, works, cite } = await import(pathToFileURL(at(render)).href);
  const site = simulateSite({ origin, groups: groups.definitions, assets: folderAssets(at(statics)), site: settings, files, render: options.render, works, cite, visitorOf: async () => crypto.randomUUID() });

  // Someone to be in each role. With one byline, it's the admin's.
  const admin = groups.list.find(g => groups.permissions([g.id]).includes('manage-people')), bylines = entries.filter(e => e.collection.name === settings.people), who = [];
  for (const g of [admin, ...groups.list.filter(g => g !== admin)]) {
    const email = `${g.id}@example.org`, id = await site.people.personWithEmail(email);
    const own = g === admin && bylines.length === 1 ? bylines[0] : null;
    await site.people.rename(id, own ? titleOf({ slug: own.slug, values: own.entry.values }) : `Someone in ${g.label}`); await site.people.setGrant({ actor: null, person: id, group: g.id, on: true });
    if (own) await site.people.setEntry({ actor: null, person: id, entry: own.slug });
    who.push([email, g.label]);
  }
  if (!keep) return { ...site, who };

  let last = site.hub.branches.get(settings.repository.base);
  /** Write what's been published since the last look. A file that has changed here meanwhile is left alone, and ours is put beside. */
  function write() {
    const head = site.hub.branches.get(settings.repository.base); if (head === last) return;
    const was = site.hub.commits.get(last).files, now = site.hub.commits.get(head).files; last = head;
    for (const f of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (same(was[f], now[f])) continue;
      const full = path.resolve(root, f), here = fs.existsSync(full) ? fs.readFileSync(full) : undefined;
      if (!full.startsWith(root + path.sep) || same(here, now[f])) continue;
      if (!same(here, was[f])) {
        if (now[f] === undefined) { log(`✗ ${f} was deleted in the CMS, but it has changed on this computer, so it's still there.`); continue; }
        const beside = path.join(root, '.cms-inator/not-written', f); fs.mkdirSync(path.dirname(beside), { recursive: true }); fs.writeFileSync(beside, now[f]);
        log(`✗ ${f} has changed on this computer since this started, so it was left alone. The CMS's version is in .cms-inator/not-written/${f}.`); continue;
      }
      if (now[f] === undefined) fs.rmSync(full); else { fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, now[f]); }
      log(`✓ ${now[f] === undefined ? 'Deleted' : 'Wrote'} ${f}`);
    }
  }
  return { ...site, who, fetch: async request => { const response = await site.fetch(request); write(); return response; } };
}
