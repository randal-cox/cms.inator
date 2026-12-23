// The demo site: invented people and pages, shaped like a small research site with gated areas.
import { fileURLToPath } from 'node:url';
import { folderAssets, readGroups, simulateSite } from '../src/sim/site.js';

const here = p => fileURLToPath(new URL(p, import.meta.url));
export const PEOPLE = [
  ['ada@example.org', 'Ada Admin', 'admins'], ['cleo@example.org', 'Cleo Curator', 'curators'],
  ['colin@example.org', 'Colin Contributor', 'contributors'], ['mia@example.org', 'Mia Member', 'members'], ['nora@example.org', 'Nora Newcomer', null]
];
export async function startDemo({ origin }) {
  const site = simulateSite({ origin, groups: readGroups(here('content/groups')), assets: folderAssets(here('site')) });
  for (const [email, name, group] of PEOPLE) {
    const id = await site.people.personWithEmail(email);
    await site.people.rename(id, name);
    if (group) await site.people.setGrant({ actor: null, person: id, group, on: true });
  }
  return site;
}
