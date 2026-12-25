/* cms.inator: what a site says about itself, from two files it keeps:

     cms.yml            what only cms.inator needs (below)
     admin/config.yml   the collections and their fields, in Sveltia CMS's own format, read as it is

     # cms.yml
     config: admin/config.yml         where Sveltia's file is
     groups: content/groups           the folder of groups
     people: people                   the collection whose entries are people
     articles: articles               the collection that's the site's main writing, for the dashboard. Left out: one called articles
     tags: tags                       the collection entries are tagged with, by a relation field. Left out: one called tags
     dates: published                 the field with the day an entry is to appear. Left out: published
     dates: { plants: planted }       or one for each collection that has its own; the rest use published. false: no field is
     show: { plants: [bed, planted] } the fields a page of a kind of the site's own shows, in order. Left out: none of them
     events: { concerts: date }       kinds that are events, and the field with their day: listed as coming up, then past. They're on the site at once
     style: /site.css                 the site's own stylesheet, added after ours to change how pages look
     addresses:                       where the build puts an entry's page, to check it's behind the right gate
       essays: "/essays/{slug}/"
     needs:                           collections that need a permission before anyone may change them
       groups: manage-people
     github:                          for CODEOWNERS: who reviews on GitHub
       owners: ["@example/publishers"]
       groups: { curators: "@example/curators" }
       people: { ada: "@ada" }

   No file or network access here; runs anywhere. */
import { KEPT, WIDGETS, misspelt } from './fields.js';
import { PERMISSIONS } from './groups.js';

const KEYS = ['config', 'groups', 'people', 'articles', 'tags', 'dates', 'show', 'events', 'style', 'addresses', 'needs', 'github'];
const FORMATS = { 'yaml-frontmatter': 'page', frontmatter: 'page', yaml: 'data', yml: 'data' };
const EXTENSION = { page: 'md', data: 'yml' };

export const SLUG = /^[\p{L}\p{N}][\p{L}\p{N}_-]*(?:\.[\p{L}\p{N}_-]+)*$/u;

/**
 * @param {object} cms  cms.yml, parsed.
 * @param {object} config  Sveltia's config, parsed.
 * @returns the site: { repository, collections, people, github, collection(name), pathOf(collection, slug), entryAt(path) }
 */
export function createSite(cms, config) {
  const problems = [], say = m => problems.push(m);
  cms ??= {}; config ??= {};
  for (const key of Object.keys(cms)) if (!KEYS.includes(key)) say(`cms.yml: unknown setting "${key}".`);

  const b = config.backend ?? {}, m = /^([\w.-]+)\/([\w.-]+)$/.exec(b.repo ?? '');
  if (b.name !== 'github' || !m) say('The CMS config\'s backend must be GitHub, with repo: owner/name.');
  const repository = m && { owner: m[1], repo: m[2], base: b.branch ?? 'main' };

  const collections = [];
  for (const c of config.collections ?? []) {
    if (!c.folder && !c.files && !c.divider) say(`Collection "${c.name ?? c.label ?? '?'}" needs a folder, such as folder: content/${c.name ?? 'its-name'}.${Object.keys(c).filter(k => /^fold/i.test(k)).map(k => ` It has "${k}".`)}`);
    if (!c.folder) continue;   // Sveltia's "file" collections: single files, which stay with Sveltia for now
    const kind = FORMATS[c.format ?? (/^ya?ml$/.test(c.extension ?? '') ? 'yaml' : 'frontmatter')];
    const folder = String(c.folder).replace(/^\/+|\/+$/g, '');
    if (!SLUG.test(c.name ?? '')) { say(`A collection has a name that can't be used: ${JSON.stringify(c.name)}.`); continue; }
    if (!kind) { say(`Collection "${c.name}": format "${c.format}" isn't supported.`); continue; }
    if (folder.split('/').some(s => !s || s.startsWith('.'))) say(`Collection "${c.name}": the folder "${c.folder}" can't be used.`);
    if (collections.some(x => x.name === c.name)) say(`Two collections are called "${c.name}".`);
    collections.push({ name: c.name, label: c.label ?? c.name, one: c.label_singular ?? c.label ?? c.name, folder, extension: c.extension ?? EXTENSION[kind], kind,
      fields: c.fields ?? [], create: c.create !== false, needs: cms.needs?.[c.name] ?? null, address: cms.addresses?.[c.name] ?? null });
  }
  const collection = name => collections.find(c => c.name === name) ?? null;
  for (const [name, p] of Object.entries(cms.needs ?? {})) {
    if (!collection(name)) say(`cms.yml: "needs" names "${name}", which isn't a collection.`);
    if (!PERMISSIONS.includes(p)) say(`cms.yml: collection "${name}" needs "${p}", which isn't a permission.`);
  }
  for (const [name, a] of Object.entries(cms.addresses ?? {})) {
    if (!collection(name)) say(`cms.yml: "addresses" names "${name}", which isn't a collection.`);
    if (typeof a !== 'string' || !a.startsWith('/') || !a.includes('{slug}')) say(`cms.yml: the address for "${name}" must start with / and contain {slug}.`);
  }
  for (const k of ['people', 'articles', 'tags']) if (cms[k] && !collection(cms[k])) say(`cms.yml: "${k}" names "${cms[k]}", which isn't a collection.`);
  // One field for every collection, or one each. A collection without the field named for all keeps to `published`, or what's dated to come there would be out today.
  const each = cms.dates !== null && typeof cms.dates === 'object', named = each ? 'published' : cms.dates ?? 'published', has = (c, n) => c.fields.some(f => f.name === n);
  if (Array.isArray(cms.dates)) say('cms.yml: "dates" is one field\'s name, or one for each collection: { plants: planted }.');
  else if (each) for (const [n, f] of Object.entries(cms.dates)) { const c = collection(n); if (!c) say(`cms.yml: "dates" names "${n}", which isn't a collection.`); else if (f !== false && !has(c, f)) say(`cms.yml: "dates" says "${f}" for "${n}", which it doesn't have as a field.`); }
  else if (cms.dates !== undefined && !collections.some(c => has(c, named))) say(`cms.yml: "dates" names "${named}", which no collection has as a field.`);
  const datesOf = c => (each ? cms.dates[c.name] || 'published' : has(c, named) ? named : has(c, 'published') ? 'published' : named);
  for (const [n, f] of Object.entries(cms.events ?? {})) {
    const c = collection(n), at = c?.fields.find(x => x.name === f); if (!c) { say(`cms.yml: "events" names "${n}", which isn't a collection.`); continue; }
    if (!at || !['date', 'datetime'].includes(at.widget)) { say(`cms.yml: "events" says "${f}" for "${n}", which isn't one of its fields with a date.`); continue; }
    if (f === datesOf(c)) say(`cms.yml: "${f}" can't be both when a "${n}" entry happens and when it's put on the site. Take it out of "dates", or name another field.`);
    c.event = f;
  }
  if (cms.style != null && !/^\/(?!\/)[\w./-]+\.css$/.test(cms.style)) say('cms.yml: "style" is the address of a stylesheet on this site, such as /site.css.');
  for (const [n, list] of Object.entries(cms.show ?? {})) {
    const c = collection(n); if (!c) { say(`cms.yml: "show" names "${n}", which isn't a collection.`); continue; }
    if (!Array.isArray(list)) { say(`cms.yml: "show" needs a list of fields for "${n}", such as [${c.fields[0]?.name ?? 'title'}].`); continue; }
    for (const f of list) if (!has(c, f)) say(`cms.yml: "show" has "${f}" for "${n}", which it doesn't have as a field.`);
    c.show = list;
  }
  // Group files say what opens the gates, so whoever may change them may open any gate.
  const groupsFolder = String(cms.groups ?? 'content/groups').replace(/^\/+|\/+$/g, ''), inside = (a, b) => (a + '/').startsWith(b + '/');
  for (const c of collections) if ((inside(c.folder, groupsFolder) || inside(groupsFolder, c.folder)) && c.needs !== 'manage-people') say(`cms.yml: collection "${c.name}" holds the groups, so it must need manage-people.`);
  // What each collection is to the CMS, whatever the site calls it: `part`. `dates` and `tagged` name its fields for those.
  const parts = { people: cms.people, articles: cms.articles ?? 'articles', tags: cms.tags ?? 'tags', settings: 'settings' };
  for (const c of collections) {
    c.part = c.folder === groupsFolder ? 'roles' : Object.keys(parts).find(k => parts[k] === c.name) ?? null; c.dates = datesOf(c);
    c.tagged = (c.fields.find(f => f.widget === 'relation' && f.collection === parts.tags) ?? c.fields.find(f => f.name === 'tags'))?.name ?? null;
  }
  // Not a mistake, since a date can mean anything. But a date someone takes for the day of publishing, and we don't, holds nothing back.
  const day = (c, f) => `{ ${collections.filter(x => x !== c && has(x, x.dates) && x.dates !== 'published').map(x => `${x.name}: ${x.dates}, `).join('')}${c.name}: ${f} }`;
  const advice = collections.filter(c => c.kind === 'page' && !has(c, c.dates) && !c.event && !(each && cms.dates[c.name] === false)).flatMap(c => c.fields.filter(f => ['date', 'datetime'].includes(f.widget)).map(f => `${c.label} have a date, "${f.name}", that doesn't hold anything back: an entry dated later is still on the site now. If it's the day to publish, put this in cms.yml: dates: ${day(c, f.name)}. If it's when something happens, put this: events: { ${c.name}: ${f.name} }. If it's neither, put this: dates: ${day(c, 'false')}`));
  for (const c of config.collections ?? []) if (c?.name && collection(c.name)) { const at = collection(c.name).label; advice.push(...misspelt(c, 'collection').map(m => `${at}: ${m}`)); for (const f of c.fields ?? []) if (f && typeof f === 'object') advice.push(...misspelt(f, 'field').map(m => `${at}, the field "${f.name}": ${m}`)); }
  for (const c of collections) for (const f of c.fields) {
    if (f?.widget === 'relation' && !(config.collections ?? []).some(x => x?.name === f.collection)) advice.push(`${c.label}, the field "${f.name}": there's no collection called "${f.collection}". There's ${collections.map(x => x.name).join(', ')}.`);
    if (f?.widget === 'select' && !(Array.isArray(f.options) && f.options.length)) advice.push(`${c.label}, the field "${f.name}": it has no options to choose from.`);
  }
  for (const c of collections) for (const f of c.fields) if (f?.widget && ![...WIDGETS, ...KEPT].includes(f.widget)) advice.push(`${c.label}: the field "${f.name}" has the widget "${f.widget}", which the form doesn't know, so it can't be edited there. It knows ${WIDGETS.filter(w => w !== 'hidden').join(', ')}.`);
  if (!collections.some(c => c.part === 'articles')) { const c = collections.find(c => c.kind === 'page' && !c.part && !['pages', 'series'].includes(c.name)); advice.push(`No collection is the site's main writing, so the front page and the feed have nothing in them. Say which is, in cms.yml: articles: ${c?.name ?? 'its-name'}`); }
  // Where pictures are kept, and the address they're served from: Sveltia's own two settings.
  const trim = v => String(v).replace(/^\/+|\/+$/g, ''), media = config.media_folder ? { folder: trim(config.media_folder), address: '/' + trim(config.public_folder ?? config.media_folder) } : null;
  if (media) {
    if (!/^[\w-]+(\/[\w-]+)*$/.test(media.folder) || !/^(\/[\w-]+)+$/.test(media.address)) say('The CMS config\'s media_folder and public_folder must be plain folder names, such as static/uploads and /uploads.');
    for (const c of collections) if (inside(c.folder, media.folder) || inside(media.folder, c.folder)) say(`Collection "${c.name}" and the pictures (media_folder) can't share a folder.`);
  }
  if (problems.length) throw new Error('The site\'s settings have mistakes:\n- ' + problems.join('\n- '));

  return {
    repository, collections, collection, advice, style: cms.style ?? null, people: cms.people ?? null, groupsFolder, media,
    github: { owners: [].concat(cms.github?.owners ?? []), groups: cms.github?.groups ?? {}, people: cms.github?.people ?? {} },
    /** An entry's file. Null if the slug could mean any other place. */
    pathOf: (c, slug) => typeof slug === 'string' && slug.length <= 200 && SLUG.test(slug) ? `${c.folder}/${slug}.${c.extension}` : null,
    entryAt(path) {
      for (const c of collections) if (path.startsWith(c.folder + '/') && path.endsWith('.' + c.extension)) { const slug = path.slice(c.folder.length + 1, -c.extension.length - 1); if (SLUG.test(slug)) return { collection: c, slug }; }
      return null;
    }
  };
}
