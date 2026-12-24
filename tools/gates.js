/* cms.inator: are a live site's private areas really closed? It asks for their pages as a stranger would, with no key and nothing signed in,
   whether our own sign-in keeps the gate or something in front does, such as Cloudflare Access. And the steps for setting that up by hand. */
import { versionsOf } from '../src/content/access.js';

const MOST = 25;   // pages asked for in each area

/** Other ways of writing an address, which a gate that compares letters could miss. */
const spellings = p => [...new Set([p, p.endsWith('/') ? p + 'index.html' : p, p.replace(/\/$/, ''), p.replace(/^\/(.)/, (_, c) => `/%${c.charCodeAt(0).toString(16)}`), '/' + p, p.replace(/^\/[^/]+/, m => m.toUpperCase())])];

/** Asks for one address, following it only while it stays where it was asked: 'closed', 'open', 'nothing' there, 'unsure', or the
    other origin that has it. */
const ANSWERS = ['closed', 'open', 'nothing', 'unsure'];
async function ask(get, origin, address, gate) {
  let url = origin + address;
  for (let i = 0; i < 5; i++) {
    const r = await get(url, { redirect: 'manual', headers: { accept: 'text/html' }, signal: AbortSignal.timeout(15000) }); await r.body?.cancel();
    if (r.status >= 300 && r.status < 400) {
      const to = URL.parse(r.headers.get('location') ?? '', url); if (!to) return 'unsure';
      let path; try { path = decodeURIComponent(to.pathname).replace(/^\/+/, '/'); } catch { return 'unsure'; }
      if (!(path + '/').toLowerCase().startsWith(gate)) return 'closed';   // sent away, to sign in
      if (to.origin !== origin) return to.origin;   // the same page at another address, which this knows nothing about
      url = to.href; continue;
    }
    return r.ok ? 'open' : [400, 401, 403].includes(r.status) ? 'closed' : [404, 410].includes(r.status) ? 'nothing' : 'unsure';
  }
  return 'unsure';
}

/** The private pages a site has, by gate: Map(gate → addresses). */
function pagesBehind(groups, entries) {
  const all = new Map(groups.list.filter(g => g.gate).map(g => [g.gate, []]));
  for (const e of entries) for (const v of versionsOf(groups, e.collection, e.slug, e.entry).versions) if (v.gate) all.get(v.gate.gate)?.push(encodeURI(v.address));
  return all;
}

/** @returns {Promise<{ problems: string[], notes: string[], asked: number }>}  A page we couldn't ask about counts as a problem. */
export async function checkGates({ groups, entries, origins, get = fetch }) {
  const problems = [], notes = []; let asked = 0;
  for (const origin of origins) for (const [gate, pages] of pagesBehind(groups, entries)) {
    const some = pages.slice(0, MOST), jobs = [gate, ...some].flatMap((p, i) => (i < 2 ? spellings(p) : [p])), found = [];
    for (let i = 0; i < jobs.length; i += 5) found.push(...await Promise.all(jobs.slice(i, i + 5).map(async p => [p, await ask(get, origin, p, gate).catch(() => 'silent')])));
    asked += found.length;
    if (found.every(f => f[1] === 'silent')) { problems.push(`Nothing answered at ${origin}. Is the address right, and the site running?`); break; }
    for (const f of found) if (f[1] === 'silent') f[1] = 'unsure';
    const open = found.filter(f => f[1] === 'open').map(f => f[0]), unsure = found.filter(f => f[1] === 'unsure').map(f => f[0]);
    for (const o of new Set(found.map(f => f[1]).filter(a => !ANSWERS.includes(a)))) if (!origins.includes(o)) problems.push(`${origin}${gate} sends people to ${o}. Check that address as well.`);
    if (open.length) problems.push(`${origin}${gate} is open to anyone: ${open.slice(0, 3).join(', ')}${open.length > 3 ? `, and ${open.length - 3} more` : ''}`);
    if (unsure.length) problems.push(`${origin}${gate}: no clear answer about ${unsure.slice(0, 3).join(', ')}${unsure.length > 3 ? `, and ${unsure.length - 3} more` : ''}. Try again.`);
    if (!open.length && !unsure.length && found.every(f => f[1] === 'nothing')) notes.push(`${origin}${gate}: nothing is there yet, so this can't tell whether it's closed.`);
    if (pages.length > MOST) notes.push(`${gate} has ${pages.length} pages. This asked for ${MOST} of them.`);
  }
  return { problems, notes, asked };
}

/** What to set up by hand in Cloudflare Access, for a site it guards instead of our own sign-in. */
export function checklist(groups, origins) {
  const hosts = origins.map(o => new URL(o).host), gates = groups.list.filter(g => g.gate), who = g => groups.list.filter(x => groups.mayRead(g.gate, [x.id])).map(x => x.label);
  const names = list => (list.length < 3 ? list.join(' and ') : `${list.slice(0, -1).join(', ')}, and ${list.at(-1)}`);
  return `# Private areas in Cloudflare Access

For a site that Cloudflare Access guards. A site using this CMS's own sign-in doesn't need any of it.
Made from the site's groups by \`cms-inator access --checklist\`. Make it again when a group or its private area changes.

## Groups

In Zero Trust, make an Access group for each, and add its people's email addresses there. They're kept by Cloudflare, not in this repository.

${groups.list.map(g => `- [ ] **${g.label}**`).join('\n')}

## Applications

One self-hosted application for each area. Under each, one policy: Allow, including only the groups named.

${gates.map(g => `### ${g.label}\n\n${hosts.map(h => `- [ ] Covers \`${h}${g.gate.replace(/\/$/, '')}\`, with nothing after it, so it takes in everything below`).join('\n')}\n- [ ] Allows ${names(who(g))}, and nobody else\n- [ ] Has no Bypass or Service Auth policy, and no "Everyone"`).join('\n\n')}

## Before anyone relies on it

- [ ] Every address the site answers at is covered. Cloudflare also gives a site a \`workers.dev\` or \`pages.dev\` address, and one for each preview. Turn those off, or cover them too
- [ ] The site is checked from outside, which needs no key. It has to say the areas are closed:

  \`cms-inator gates ${origins.join(' ')}\`
`;
}
