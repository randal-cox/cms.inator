/* cms.inator: brings a WordPress export into a site's folder. It only adds files: an entry that's there already is never changed, so it can be run again. */
import fs from 'node:fs';
import path from 'node:path';
import { planImport, readExport, uploadOf } from '../src/import/wordpress.js';
import { readEntry, visibilityOf } from '../src/content/entries.js';
import { oldAddress } from '../src/content/old-address.js';
import { passagesOf } from '../src/content/passages.js';
import { BadPicture, cleanPicture, pictureName } from '../src/content/pictures.js';
import { tangled } from '../src/content/tangled.js';
import { writeFrontMatter, writeYaml } from '../src/content/yaml.js';

const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`;
/** @param {{ root: string, site: object, groups: object, entries: Array, file: string, uploads?: string|null, drafts?: boolean, write?: boolean }} o */
export async function importWordpress({ root, site, groups, entries, file, uploads = null, drafts = false, write = false }) {
  let xml; try { xml = fs.readFileSync(file, 'utf8'); } catch { throw new Error(`${file} can't be read.`); }
  const from = readExport(xml), lines = [], say = t => lines.push(t);
  const of = kind => site.collections.find(c => c.part === kind) ?? site.collection(kind), has = new Set(entries.map(e => `${e.collection.name}/${e.slug}`)), named = kind => entries.filter(e => e.collection === of(kind)).map(e => ({ slug: e.slug, name: String(e.entry.values.name ?? e.entry.values.title ?? '') }));
  const options = { drafts, old: at => oldAddress(at, { groups, media: site.media })?.address ?? null, people: named('people'), tags: named('tags'), addressOf: (kind, slug) => (of(kind)?.address ?? `/${kind}/{slug}/`).replaceAll('{slug}', slug), taken: (kind, slug) => { const c = of(kind), at = c && site.pathOf(c, slug); return !c || !at || has.has(`${c.name}/${slug}`) || fs.existsSync(path.join(root, at)); } };
  for (const kind of ['articles', 'pages', 'tags', 'people']) if (!of(kind)) throw new Error(`The site has no ${kind} to put them in.`);
  const pictures = new Map(), files = new Map(), missing = [];
  if (uploads !== null) {
    if (!site.media) throw new Error('The site has nowhere to keep pictures (media_folder).');
    let base; try { base = fs.realpathSync(uploads); } catch { throw new Error(`${uploads} isn't there.`); }
    for (const src of planImport(from, options).used) {
      let why = 'isn\'t in that folder';
      for (const name of uploadOf(src, from.site.url)) {
        // Only a file that's really inside that folder, whatever the name or a link in it says.
        let full; try { full = fs.realpathSync(path.join(base, name)); } catch { continue; } if (!full.startsWith(base + path.sep) || !fs.statSync(full).isFile()) continue;
        try { const clean = cleanPicture(new Uint8Array(fs.readFileSync(full))), called = await pictureName(name, clean); pictures.set(src, `${site.media.address}/${called}`); files.set(`${site.media.folder}/${called}`, clean.bytes); why = null; break; } catch (e) { if (!(e instanceof BadPicture)) throw e; why = e.message; }
      }
      if (why) missing.push(`${src}: ${why}`);
    }
  }
  const plan = planImport(from, { ...options, pictures }), refused = [], lacks = new Set(), made = [];
  for (const e of plan.entries) {
    const c = of(e.kind), at = site.pathOf(c, e.slug), values = Object.fromEntries(Object.entries(e.values).filter(([k, v]) => { if (v === undefined) return false; const can = k === 'formerly' || c.fields.some(f => f.name === k); if (!can) lacks.add(`${c.label} have no "${k}"`); return can; }));
    // Without that field, nothing would keep it off the site.
    if (e.values.draft && !values.draft) { refused.push(`${e.from}: ${c.label} can't be kept off the site.`); continue; }
    const text = c.kind === 'data' ? writeYaml('', values) : `${writeFrontMatter('', values)}\n${e.body}\n`, back = readEntry(c, text), v = visibilityOf(back), knot = tangled(e.body), problem = passagesOf(back).problem ?? v.problem ?? (knot ? `text ${knot}` : null);
    if (problem || v.kind !== 'public' || Object.keys({ ...values, ...back.values }).some(k => JSON.stringify(back.values[k]) !== JSON.stringify(values[k])) || back.body.trim() !== e.body) { refused.push(`${e.from}: ${problem ?? 'its fields don\'t read back as they were'}.`); continue; }
    made.push({ ...e, path: at, text });
  }
  // One that's refused takes its links with it, and a byline or tag only it had stays: harmless, and seen in the list.
  const kinds = { articles: 'article', pages: 'page', tags: 'tag', people: 'person' }, count = made.reduce((n, e) => ({ ...n, [e.kind]: (n[e.kind] ?? 0) + 1 }), {});
  say(`${write ? 'Wrote' : 'Would write'} ${Object.entries(kinds).map(([k, one]) => many(count[k] ?? 0, one, k)).join(', ')}, and ${many(files.size, 'picture')}, from "${from.site.title}".`);
  const some = (list, head) => { if (list.length) { say(head); list.slice(0, 20).forEach(l => say(`  · ${l}`)); if (list.length > 20) say(`  · and ${list.length - 20} more`); } };
  some(refused, 'Not brought in:'); if (plan.there.length) say(`${many(plan.there.length, 'entry', 'entries')} already there, not changed.`);
  if (plan.off.size) say(`Left out, because readers couldn't see them: ${[...plan.off].map(([k, n]) => `${n} ${k}`).join(', ')}. --drafts brings them, kept off the site. Whoever can open the site's repository can still read them.`);
  if (drafts && made.some(e => e.values.draft)) say(`${many(made.filter(e => e.values.draft).length, 'entry is', 'entries are')} off the site until published. Whoever can open the site's repository can still read them.`);
  if (from.left.size) say(`Not carried over: ${[...from.left].map(([k, n]) => `${n} ${k}`).join(', ')}.`);
  const on = plan.moved.filter(([, to]) => made.some(e => options.addressOf(e.kind, e.slug) === to)), kept = on.filter(([, to]) => made.some(e => e.values.formerly && options.addressOf(e.kind, e.slug) === to)).length;
  if (on.length) say(`${kept} of ${on.length} old addresses will lead to the new ones, once the old site's own name points here.${kept < on.length ? ' The rest are the same as before, or can\'t be kept, such as ones with "?p=".' : ''}`);
  some(plan.notes, 'People:'); some([...lacks], 'Fields this site doesn\'t have, so left out:'); some(missing, 'Pictures not copied, so still shown from the old site:');
  if (uploads === null && plan.used.size) say(`${many(plan.used.size, 'picture')} would still come from the old site. To bring them, copy its wp-content/uploads folder here and add --uploads <folder>.`);
  some(made.filter(e => e.notes.length).map(e => `${e.kind}/${e.slug}: ${e.notes.join('; ')}`), 'To look at by hand:');
  if (write) for (const [at, data] of [...files, ...made.map(e => [e.path, e.text])]) { const full = path.join(root, at); fs.mkdirSync(path.dirname(full), { recursive: true }); try { fs.writeFileSync(full, data, { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; } }
  else say('Nothing is written yet. Add --write to do it.');
  return { lines, made, files, moved: plan.moved, refused };
}
