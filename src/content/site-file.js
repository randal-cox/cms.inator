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
     addresses:                       where the build puts an entry's page, to check it's behind the right gate
       essays: "/essays/{slug}/"
     needs:                           collections that need a permission before anyone may change them
       groups: manage-people
     github:                          for CODEOWNERS: who reviews on GitHub
       owners: ["@example/publishers"]
       groups: { curators: "@example/curators" }
       people: { ada: "@ada" }

   No file or network access here; runs anywhere. */
import { PERMISSIONS } from './groups.js';

const KEYS = ['config', 'groups', 'people', 'articles', 'tags', 'dates', 'addresses', 'needs', 'github'];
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
  const dates = cms.dates ?? 'published';
  if (cms.dates !== undefined && !collections.some(c => c.fields.some(f => f.name === dates))) say(`cms.yml: "dates" names "${dates}", which no collection has as a field.`);
  // Group files say what opens the gates, so whoever may change them may open any gate.
  const groupsFolder = String(cms.groups ?? 'content/groups').replace(/^\/+|\/+$/g, ''), inside = (a, b) => (a + '/').startsWith(b + '/');
  for (const c of collections) if ((inside(c.folder, groupsFolder) || inside(groupsFolder, c.folder)) && c.needs !== 'manage-people') say(`cms.yml: collection "${c.name}" holds the groups, so it must need manage-people.`);
  // What each collection is to the CMS, whatever the site calls it: `part`. `dates` and `tagged` name its fields for those.
  const parts = { people: cms.people, articles: cms.articles ?? 'articles', tags: cms.tags ?? 'tags', settings: 'settings' };
  for (const c of collections) {
    c.part = c.folder === groupsFolder ? 'roles' : Object.keys(parts).find(k => parts[k] === c.name) ?? null; c.dates = dates;
    c.tagged = (c.fields.find(f => f.widget === 'relation' && f.collection === parts.tags) ?? c.fields.find(f => f.name === 'tags'))?.name ?? null;
  }
  // Not a mistake, since a date can mean anything. But a date someone takes for the day of publishing, and we don't, holds nothing back.
  const advice = collections.filter(c => c.kind === 'page' && !c.fields.some(f => f.name === dates)).flatMap(c => c.fields.filter(f => ['date', 'datetime'].includes(f.widget)).map(f => `${c.label} have a date, "${f.name}", that the CMS doesn't use: an entry dated later is still on the site now. If it's the day to publish, add this to cms.yml: dates: ${f.name}`));
  // Where pictures are kept, and the address they're served from: Sveltia's own two settings.
  const trim = v => String(v).replace(/^\/+|\/+$/g, ''), media = config.media_folder ? { folder: trim(config.media_folder), address: '/' + trim(config.public_folder ?? config.media_folder) } : null;
  if (media) {
    if (!/^[\w-]+(\/[\w-]+)*$/.test(media.folder) || !/^(\/[\w-]+)+$/.test(media.address)) say('The CMS config\'s media_folder and public_folder must be plain folder names, such as static/uploads and /uploads.');
    for (const c of collections) if (inside(c.folder, media.folder) || inside(media.folder, c.folder)) say(`Collection "${c.name}" and the pictures (media_folder) can't share a folder.`);
  }
  if (problems.length) throw new Error('The site\'s settings have mistakes:\n- ' + problems.join('\n- '));

  return {
    repository, collections, collection, advice, people: cms.people ?? null, groupsFolder, media,
    github: { owners: [].concat(cms.github?.owners ?? []), groups: cms.github?.groups ?? {}, people: cms.github?.people ?? {} },
    /** An entry's file. Null if the slug could mean any other place. */
    pathOf: (c, slug) => typeof slug === 'string' && slug.length <= 200 && SLUG.test(slug) ? `${c.folder}/${slug}.${c.extension}` : null,
    entryAt(path) {
      for (const c of collections) if (path.startsWith(c.folder + '/') && path.endsWith('.' + c.extension)) { const slug = path.slice(c.folder.length + 1, -c.extension.length - 1); if (SLUG.test(slug)) return { collection: c, slug }; }
      return null;
    }
  };
}
