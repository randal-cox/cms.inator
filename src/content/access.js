/* cms.inator: where a restricted entry's page may live, and access.json for hosts that keep their own gate.
   "Access protects addresses, not files": a restricted page is safe only if its address is behind the right gate. */
import { visibilityOf } from './entries.js';
import { passagesOf } from './passages.js';

/** What opens each gate, for a host (such as Cloudflare Access) that enforces it outside our own app. */
export const accessFile = groups => ({
  version: 1,
  gates: groups.list.filter(g => g.gate).map(g => ({ path: g.gate, label: g.label, groups: groups.list.filter(x => groups.mayRead(g.gate, [x.id])).map(x => x.id) }))
});

/**
 * An entry's address: the collection's own, or for a restricted entry, the same behind a gate, /curators/essays/x/. The
 * gate must open for every group the entry names, and for nobody else.
 * @returns {{ address: string | null, problem?: string }}
 */
export function addressOf(groups, collection, slug, entry) {
  if (!collection.address) return { address: null };
  const plain = collection.address.replaceAll('{slug}', slug), v = visibilityOf(entry);
  if (v.problem) return { address: null, problem: `"visibility" ${v.problem}` };
  if (v.kind !== 'groups') return { address: plain };
  const unknown = v.groups.filter(g => !groups.get(g));
  if (unknown.length) return { address: null, problem: `"visibility" names a group that doesn't exist: ${unknown.join(', ')}` };
  const gate = groups.list.find(g => g.gate && v.groups.every(x => groups.expand([x]).includes(g.id)) && groups.expand([g.id]).some(x => v.groups.includes(x)));
  if (!gate) return { address: null, problem: v.groups.length === 1 ? `the group "${v.groups[0]}" has no gate, so nothing can keep its pages private` : `no one gate opens for exactly these groups: ${v.groups.join(', ')}. Make a group with a gate that each of them includes` };
  return { address: gate.gate + plain.slice(1) };
}

/**
 * Every version of an entry's page: the one at its own address, and a fuller one behind each gate that lets someone read
 * more of it. `gate` is the group whose gate it's behind, or null. `sees(groups)`: whether this version has a part for them.
 * A fuller version is only made where the gate also lets its readers see the rest of the entry.
 * @returns {{ versions: Array<{ address, gate, sees }>, problem?: string }}
 */
export function versionsOf(groups, collection, slug, entry) {
  const { address, problem } = addressOf(groups, collection, slug, entry), told = passagesOf(entry), none = problem => ({ versions: [], problem });
  if (problem) return none(problem);
  if (told.problem) return none(`its text ${told.problem}`);
  if (address === null) return told.passages.length ? none('its text has a part for some readers, but it has no page of its own') : { versions: [] };
  const gateAt = path => groups.gatesFor(path).sort((a, b) => b.gate.length - a.gate.length)[0] ?? null, through = gate => (gate ? groups.expand([gate.id]) : []);
  const gate = visibilityOf(entry).kind === 'groups' ? gateAt(address) : null, needs = new Map();
  for (const p of told.passages) {
    const to = addressOf(groups, collection, slug, { values: { visibility: p.groups }, unreadable: [] });
    if (to.problem) return none(to.problem.replace('"visibility" names', 'a part of its text is for').replace(/^the group/, 'a part of its text is for some readers, and the group'));
    const g = gateAt(to.address); needs.set(String(p.groups), g);
    if (gate && !through(gate).includes(g.id) && !through(g).includes(gate.id)) return none(`a part of its text is for ${g.label}, who can't all read the rest of it`);
  }
  const make = (gate, address) => ({ address, gate, sees: list => through(gate).includes(needs.get(String(list)).id) }), base = make(gate, address);
  const more = [...new Set(needs.values())].filter(g => !through(gate).includes(g.id));
  return { versions: [base, ...more.map(g => make(g, addressOf(groups, collection, slug, { values: { visibility: g.id }, unreadable: [] }).address))] };
}
