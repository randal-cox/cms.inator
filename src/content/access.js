/* cms.inator: where a restricted entry's page may live, and access.json for hosts that keep their own gate.
   "Access protects addresses, not files": a restricted page is safe only if its address is behind the right gate. */
import { visibilityOf } from './entries.js';

/** What opens each gate, for a host (such as Cloudflare Access) that enforces it outside our own app. */
export const accessFile = groups => ({
  version: 1,
  gates: groups.list.filter(g => g.gate).map(g => ({ path: g.gate, label: g.label, groups: groups.list.filter(x => groups.expand([x.id]).includes(g.id)).map(x => x.id) }))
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
