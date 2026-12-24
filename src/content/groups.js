/* cms.inator: groups, as data. Each group is one small YAML file kept with the site's content:

     # content/groups/curators.yml
     label: Curators
     gate: /curators/                    the address prefix this group opens (optional)
     includes: [contributors]            a curator also gets everything contributors get
     may: [edit-others, mark-ready]      what the group may do in the CMS (optional)

   Changing what a group includes is an edit to one line. Definitions with a mistake are refused as a whole: a gate
   must never open, or quietly vanish, because of a typo. No file or network access here; runs anywhere. */
import { readYaml } from './yaml.js';

/** Everything a group's `may` can say. An unknown word is a mistake, not a new permission. */
export const PERMISSIONS = ['open-drafts', 'edit-others', 'mark-ready', 'publish', 'manage-people'];

const KEYS = new Set(['label', 'description', 'gate', 'includes', 'may']);
const ID = /^[a-z][a-z0-9-]*$/;
const GATE = /^\/(?:[a-z0-9][a-z0-9_-]*\/)+$/;

/** One group file's fields. Throws on anything it can't read, rather than leaving it out. */
export function parseGroup(id, text) {
  const { values, editable, order, stray } = readYaml(text);
  if (stray !== null) throw new Error(`Group "${id}": can't read the line: ${stray.slice(0, 80)}`);
  if (order.includes('gate') && values.gate === null) throw new Error(`Group "${id}": "gate" is empty. Give its address, or take the line out.`);
  for (const key of order) if (!editable[key]) throw new Error(`Group "${id}": can't read "${key}". Check the spaces before it: each field starts at the beginning of a line.`);
  if (new Set(order).size !== order.length) throw new Error(`Group "${id}": a field is written twice.`);
  return values;
}

/** Every problem in a set of definitions ({ id: fields }), in words. An empty list means they are sound. */
export function checkGroups(defs) {
  const problems = [], gates = new Map(), has = id => Object.hasOwn(defs, id);
  for (const [id, g] of Object.entries(defs)) {
    const say = m => problems.push(`Group "${id}": ${m}`);
    if (!ID.test(id)) say('the name must be lowercase letters, digits, and hyphens.');
    for (const key of Object.keys(g)) if (!KEYS.has(key)) say(`unknown field "${key}".`);
    if (typeof g.label !== 'string' || !g.label.trim()) say('needs a label.');
    if (g.gate != null) {
      if (typeof g.gate !== 'string' || !GATE.test(g.gate)) say('the gate must look like /members/, in lowercase.');
      else if (/^\/(account|you)\//.test(g.gate)) say(`${g.gate} is where people see their own account, so it can't be a gate.`);
      else if (gates.has(g.gate)) say(`"${gates.get(g.gate)}" already has the gate ${g.gate}`);
      else gates.set(g.gate, id);
    }
    for (const key of ['includes', 'may']) if (g[key] != null && !Array.isArray(g[key])) say(`"${key}" must be a list.`);
    for (const other of [].concat(g.includes ?? [])) if (!has(other)) say(`includes "${other}", which isn't a group.`);
    for (const p of [].concat(g.may ?? [])) if (!PERMISSIONS.includes(p)) say(`"${p}" isn't a permission. Choose from: ${PERMISSIONS.join(', ')}.`);
  }
  // Two groups that include each other would be the same group: almost certainly a mistake that opens a gate.
  const done = new Set();
  const walk = (id, path) => {
    if (path.includes(id)) { problems.push(`Groups include each other in a circle: ${[...path.slice(path.indexOf(id)), id].join(' → ')}.`); return; }
    if (done.has(id) || !has(id)) return;
    for (const other of [].concat(defs[id].includes ?? [])) walk(other, [...path, id]);
    done.add(id);
  };
  for (const id of Object.keys(defs)) walk(id, []);
  return problems;
}

/**
 * The site's groups, ready to answer questions.
 * @param {Record<string, { label: string, gate?: string, includes?: string[], may?: string[] }>} defs
 */
export function createGroups(defs) {
  const problems = checkGroups(defs);
  if (problems.length) throw new Error('The groups have mistakes:\n- ' + problems.join('\n- '));
  const list = Object.entries(defs).map(([id, g]) => ({ id, label: g.label, description: g.description ?? '', gate: g.gate ?? null, includes: g.includes ?? [], may: g.may ?? [] }));
  const byId = new Map(list.map(g => [g.id, g]));

  /** The groups someone is in, given the ones they were put in: those, and all they include. Unknown names give nothing. */
  function expand(granted) {
    const out = new Set(), add = id => { const g = byId.get(id); if (!g || out.has(id)) return; out.add(id); g.includes.forEach(add); };
    for (const id of granted) add(id);
    return list.filter(g => out.has(g.id)).map(g => g.id);
  }
  /** What someone may do in the CMS, given the groups they were put in. */
  const permissions = granted => { const all = new Set(expand(granted).flatMap(id => byId.get(id).may)); return PERMISSIONS.filter(p => all.has(p)); };
  /** Being put in any of these gives `permission`. */
  const groupsThatMay = permission => list.filter(g => permissions([g.id]).includes(permission)).map(g => g.id);
  /** Every group whose gate covers this (canonical) path. A gate inside a gate needs both. Up and down again, because some disks take /memberſ/ for /members/. */
  const gatesFor = path => { const p = path.toUpperCase().toLowerCase(); return list.filter(g => g.gate && (p.startsWith(g.gate) || p === g.gate.slice(0, -1))); };
  const mayRead = (path, granted) => { const mine = expand(granted); return gatesFor(path).every(g => mine.includes(g.id)); };

  return { definitions: defs, list, get: id => byId.get(id) ?? null, expand, permissions, groupsThatMay, gatesFor, mayRead };
}

/**
 * The one form of a request's path that both the gate and the file server see, or null if there's any doubt about
 * which file it means (then it's refused). Without this, /%6dembers/ or /members%3F could pass the gate and still be
 * served as /members/.
 */
export function canonicalPath(pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return null; }
  if (!p.startsWith('/') || /[\\\0-\x1f\x7f%;?#]|\/\//.test(p)) return null;
  if (p.split('/').some(s => s === '.' || s === '..')) return null;
  return p;
}
