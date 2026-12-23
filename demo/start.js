// The demo site: invented people and pages, shaped like a small research site with gated areas.
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { folderAssets, simulateSite } from '../src/sim/site.js';
import { listFiles, readSite } from '../tools/read-site.js';

const here = p => fileURLToPath(new URL(p, import.meta.url));
export const PEOPLE = [
  ['ada@example.org', 'Ada Admin', 'admins', 'ada'], ['cleo@example.org', 'Cleo Curator', 'curators', 'cleo'],
  ['colin@example.org', 'Colin Contributor', 'contributors', 'colin'], ['mia@example.org', 'Mia Member', 'members'], ['nora@example.org', 'Nora Newcomer', null]
];
export async function startDemo({ origin }) {
  const { site: settings, groups } = readSite(here('.')), files = Object.fromEntries(listFiles(here('.')).filter(f => /^(content|admin)\/|^cms\.yml$/.test(f)).map(f => [f, fs.readFileSync(here(f), 'utf8')]));
  const site = simulateSite({ origin, groups: groups.definitions, assets: folderAssets(here('site')), site: settings, files });
  for (const [email, name, group, entry] of PEOPLE) {
    const id = await site.people.personWithEmail(email);
    await site.people.rename(id, name);
    if (group) await site.people.setGrant({ actor: null, person: id, group, on: true });
    if (entry) await site.people.setEntry({ actor: null, person: id, entry });
  }
  return site;
}
