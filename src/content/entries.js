/* cms.inator: what an entry's own fields say about who may see and change it.

     visibility: public            the default. Or: unlisted (public, but in no list), or a group, or [groups]
     editors: [ada, curators]      people or groups who may edit it, besides its authors and those who may edit others'

   A field we can't read is treated as the stricter answer. No file or network access here; runs anywhere. */
import { splitFrontMatter } from './frontmatter.js';
import { passagesOf } from './passages.js';
import { readFrontMatter, readYaml } from './yaml.js';

/** Are these the same word but for up to two slips: a letter missing, added, changed, or two swapped? */
function nearly(a, b) {
  if (Math.abs(a.length - b.length) > 2) return false;
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) row = row.reduce((out, up, j) => { out.push(j === 0 ? i : Math.min(up + 1, out[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))); return out; }, []);
  return row[b.length] <= 2;
}

const bare = l => l.replace(/\p{Cf}/gu, '').trim();
/**
 * A line that sets who may see the entry where YAML doesn't take it as a field: indented under another one, or above the text because
 * the `---` lines are damaged or in the wrong place. Someone meant it, so the entry can't be taken for public.
 */
function astray(frontMatter, body) {
  const key = l => /^(?:-\s+)?["']?([\p{L}_-]+)["']?\s*[:：]/u.exec(bare(l))?.[1].toLowerCase(), sets = l => { const k = key(l); return !!k && nearly(k, 'visibility'); };
  const inside = frontMatter.split(/\r\n|\r|\n/).find(l => /^[^\p{L}"'#]/u.test(l) && sets(l)); if (inside) return bare(inside);
  const top = body.replace(/^\s+/, '').split(/\r\n|\r|\n/), end = top.findIndex(l => /^\s*(-{3,}|\.{3})\s*$/.test(l) && l !== top[0]), gap = top.findIndex(l => !l.trim());
  const first = top.slice(0, Math.max(gap < 0 ? top.length : gap, frontMatter ? 0 : end));
  // Under sound front matter it's only a slip if it reads like a field: "Visibility: ten miles, and falling" is a sentence.
  const l = first.find(l => sets(l) && (!frontMatter || /^visibility:\s*["'[]*[a-z][a-z0-9-]*(?:["'\],\s]+[a-z][a-z0-9-]*)*["'\]\s]*$/.test(bare(l)) && bare(l).split(/\s+/).length < 5)); return l ? bare(l) : null;
}

/** An entry's fields and text. `unreadable` lists fields that are there but too complex to read. */
export function readEntry(collection, text) {
  const { frontMatter, body } = collection.kind === 'data' ? { frontMatter: text, body: '' } : splitFrontMatter(text);
  const { values, editable, order, stray } = collection.kind === 'data' ? readYaml(text) : readFrontMatter(frontMatter);
  const twice = order.filter((k, i) => order.indexOf(k) !== i);
  const misspelt = order.find(k => k !== 'visibility' && nearly(k.toLowerCase(), 'visibility'));
  const lost = collection.kind === 'data' ? astray(text, '') : astray(frontMatter, body);
  // Who may see it could be in a line we can't read, or in front matter that wasn't written as front matter at all.
  const unsure = stray !== null || misspelt || lost || (collection.kind !== 'data' && !frontMatter && /^[\s\p{Cf}]*(---|\+\+\+|—[-—]*[ \t]*[\r\n])/u.test(text));
  return { values, body, dates: collection.dates ?? 'published', stray: stray ?? (misspelt ? `${misspelt}:` : lost), unreadable: order.filter(k => !editable[k]).concat(twice, unsure ? 'visibility' : []) };
}

const names = v => [].concat(v ?? []).map(String);

/** { kind: 'public' | 'unlisted' | 'groups', groups }. Anything unclear gives groups: [], which nobody is in. */
export function visibilityOf(entry) {
  const v = entry.values.visibility;
  if (entry.unreadable.includes('visibility')) return { kind: 'groups', groups: [], problem: entry.stray ? `can't be told for sure, because of the line: ${entry.stray.slice(0, 80)}${entry.stray.includes(':') ? '' : ' (it has no colon after the field\'s name)'}` : 'can\'t be read' };
  if (v == null || v === 'public') return { kind: 'public', groups: [] };
  if (v === 'unlisted') return { kind: 'unlisted', groups: [] };
  const groups = names(v);
  if (!groups.length || groups.includes('public') || groups.includes('unlisted')) return { kind: 'groups', groups: [], problem: 'must be public, unlisted, or a list of groups' };
  return { kind: 'groups', groups };
}

/** Is this entry this person's own: they're an author, they're named in `editors`, or it's their page? */
function isOwn(me, { site, collection, slug, entry }) {
  const mine = me.person.entry;
  if (site.people && collection.name === site.people) { if (mine && slug === mine) return true; }
  const readable = key => entry.unreadable.includes(key) ? [] : names(entry.values[key]);
  const people = [...readable('authors'), ...readable('author'), ...readable('editors')];
  return (!!mine && people.includes(mine)) || readable('editors').some(g => me.groups.includes(g));
}

/** May this person see the entry in the CMS? */
export function mayOpen(me, at) {
  if (!me?.may.includes('open-drafts')) return false;
  if (at.collection.needs && !me.may.includes(at.collection.needs)) return false;
  const v = visibilityOf(at.entry), { passages, problem } = passagesOf(at.entry), among = groups => groups.some(g => me.groups.includes(g));
  // Whoever opens it reads the file, with every part in it.
  return ((v.kind !== 'groups' || among(v.groups)) && !problem && passages.every(p => among(p.groups))) || isOwn(me, at) || me.may.includes('manage-people');
}

/** May this person change the entry? Judge by the entry as it's stored now, never by what they sent. */
export const mayEdit = (me, at) => mayOpen(me, at) && (me.may.includes('edit-others') || isOwn(me, at));
