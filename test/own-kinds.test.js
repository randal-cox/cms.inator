// Kinds of entry a site adds itself, and usual ones it calls something else: they have pages of their own, and nothing private in them is named elsewhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGroups } from '../src/content/groups.js';
import { createSite } from '../src/content/site-file.js';
import { readEntry } from '../src/content/entries.js';
import { wrongFields } from '../src/content/fields.js';
import { findLeaks } from '../src/content/leaks.js';
import { listsOf } from '../src/content/menu.js';
import { buildSite } from '../src/site/build.js';

const field = (name, widget = 'string', more = {}) => ({ name, label: name[0].toUpperCase() + name.slice(1), widget, required: false, ...more });
const many = (name, collection) => field(name, 'relation', { collection, value_field: '{{slug}}', multiple: true });
const CONFIG = { backend: { name: 'github', repo: 'example/garden' }, media_folder: 'static/uploads', public_folder: '/uploads', collections: [
  { name: 'news', label: 'News', label_singular: 'News post', folder: 'news', fields: [field('title'), field('published', 'datetime'), many('authors', 'people'), many('tags', 'tags'), field('visibility')] },
  { name: 'plants', label: 'Plants', label_singular: 'Plant', folder: 'plants', fields: [field('title', 'string', { required: true }), field('bed', 'select', { options: ['North', { label: 'The south bed', value: 's' }] }), field('planted', 'datetime'), field('edible', 'boolean'), field('secret'), many('keeper', 'people'), many('near', 'plants'), many('tags', 'tags'), field('image', 'image'), field('visibility')] },
  { name: 'tags', label: 'Tags', folder: 'tags', fields: [field('title')] }, { name: 'people', label: 'Bylines', folder: 'people', format: 'yaml', extension: 'yml', fields: [field('name'), field('visibility')] },
  { name: 'pages', label: 'Pages', folder: 'pages', fields: [field('title'), field('menu', 'boolean')] }] };
const CMS = { groups: 'roles', people: 'people', articles: 'news', dates: { plants: false }, show: { plants: ['bed', 'planted', 'edible', 'keeper', 'near'] },
  addresses: { news: '/news/{slug}/', plants: '/plants/{slug}/', tags: '/tags/{slug}/', people: '/people/{slug}/', pages: '/{slug}/' } };
const groups = createGroups({ admins: { label: 'Admins', may: ['manage-people'], includes: ['shed'] }, shed: { label: 'Shed', gate: '/shed/' } });
const md = (front, text = 'Some words.') => `---\n${front}\n---\n\n${text}\n`;
const FILES = {
  'news/hello.md': md('title: Hello\npublished: 2026-11-01\nauthors: [rosa]\ntags: [green]'),
  'plants/kale.md': md('title: Kale\nbed: s\nplanted: 2027-05-01\nedible: true\nsecret: BURIED\nkeeper: [rosa, hidden]\nnear: [leek, log]\ntags: [green]', 'Hardy.\n\n{access shed}\n\nKEYHOLE.\n\n{access end}'),
  'plants/leek.md': md('title: Leek'), 'plants/log.md': md('title: QUIXOTIC log\nbed: North\nnear: [kale]\nvisibility: [shed]'), 'plants/odd.md': md('title: Unlisted fern\nvisibility: unlisted'),
  'tags/green.md': md('title: Green'), 'people/rosa.yml': 'name: Rosa Blum\n', 'people/hidden.yml': 'name: ZEBEDEE\nvisibility: [shed]\n', 'pages/about.md': md('title: About')
};
function built(cms = {}, files = {}, config = CONFIG) {
  const site = createSite({ ...CMS, ...cms }, config), entries = Object.entries({ ...FILES, ...files }).map(([p, text]) => { const at = site.entryAt(p); return { ...at, text, entry: readEntry(at.collection, text) }; });
  const out = buildSite({ site, groups, entries, render: s => `<p>${s}</p>`, now: Date.UTC(2026, 11, 24), origin: 'https://garden.example' });
  return { ...out, site, entries, leaks: findLeaks({ groups, entries, media: site.media, files: [...out.files].map(([p, text]) => ({ path: p, text })) }) };
}

test('a kind of the site\'s own has a list, a page for each entry, and a place in the menu, search, and site map', () => {
  const { files, problems, notes, leaks } = built(), page = files.get('/plants/kale/index.html'), list = files.get('/plants/index.html');
  assert.deepEqual([problems, notes, leaks], [[], [], []]);
  assert.match(list, /<h1>Plants<\/h1>/); assert.match(list, /Kale[\s\S]*Leek/); assert.match(files.get('/index.html'), /<nav aria-label="Main">.*href="\/plants\/">Plants</);
  assert.match(page, /<dt>Bed<\/dt><dd dir="auto">The south bed</); assert.match(page, /<dt>Edible<\/dt><dd dir="auto">Yes</); assert.match(page, /<dt>Planted<\/dt><dd dir="auto">1 May 2027</); assert.match(page, /data-edit="plants\/kale"/);
  assert.match(files.get('/sitemap.xml'), /\/plants\/<\/loc>[\s\S]*\/plants\/kale\//); assert.equal(JSON.parse(files.get('/search.json')).find(e => e.url === '/plants/kale/').of, 'Plant');
  assert.match(files.get('/tags/green/index.html'), /<h2>Plants<\/h2>[\s\S]*Kale/);
});

test('nothing private in it is named where everyone can see, and it all has pages where they can', () => {
  const { files } = built();
  for (const [p, text] of files) if (!p.startsWith('/shed/')) { for (const s of ['QUIXOTIC', 'ZEBEDEE', 'KEYHOLE', 'plants/log']) assert.ok(!text.includes(s), `${p}: ${s}`); if (p !== '/plants/odd/index.html') assert.ok(!text.includes('Unlisted fern'), p); }
  for (const [p, text] of files) assert.ok(!text.includes('BURIED'), `${p} has a field nobody asked to show`);
  const inside = files.get('/shed/plants/log/index.html'); assert.match(inside, /QUIXOTIC/); assert.match(inside, /href="\/plants\/kale\/">Kale/); assert.match(files.get('/shed/plants/kale/index.html'), /KEYHOLE/); assert.match(files.get('/shed/plants/kale/index.html'), /ZEBEDEE/);
  // Every link on the site to a page of its own goes somewhere.
  for (const [p, text] of files) for (const [, to] of text.matchAll(/<a [^>]*href="(\/[^"#?]*)/g)) if (!/^\/(account|you|cms)\//.test(to)) assert.ok(files.has(to) || files.has(`${to}index.html`), `${p} links to ${to}`);
});

test('the site\'s main writing keeps its pages, whatever it\'s called', () => {
  const { files, site } = built(); assert.match(files.get('/news/index.html'), /<h1>News<\/h1>[\s\S]*1 news post,[\s\S]*Hello/); assert.match(files.get('/news/hello/index.html'), /Rosa Blum/); assert.match(files.get('/feed.xml'), /Hello/); assert.ok(!files.has('/articles/index.html'));
  assert.deepEqual(site.advice, []); const { articles, ...rest } = CMS; assert.match(createSite(rest, CONFIG).advice.join(), /articles: news/);
});

test('a date means "publish then" only for the collection it\'s named for', () => {
  const later = { 'news/later.md': md('title: LATER\npublished: 2027-02-01') };
  for (const dates of [{ plants: 'planted' }, 'planted']) { const { files } = built({ dates }, later); assert.ok(![...files.values()].some(t => t.includes('LATER')), JSON.stringify(dates)); assert.ok(!files.has('/plants/kale/index.html')); assert.ok(files.has('/plants/leek/index.html')); }
  const { dates, ...rest } = CMS; assert.match(createSite(rest, CONFIG).advice.join(), /still on the site now.*dates: \{ plants: planted \}.*dates: \{ plants: false \}/);
  assert.throws(() => createSite({ ...CMS, dates: { plant: 'planted' } }, CONFIG), /"plant", which isn't/); assert.throws(() => createSite({ ...CMS, dates: { plants: 'day' } }, CONFIG), /"day" for "plants"/); assert.throws(() => createSite({ ...CMS, dates: ['planted'] }, CONFIG), /one for each/);
});

test('the site\'s own stylesheet comes after ours, and only from the site itself', () => {
  assert.match(built({ style: '/site.css' }).files.get('/news/index.html'), /theme\.css"><link rel="stylesheet" href="\/site\.css">/);
  for (const style of ['//evil.example/a.css', 'https://evil.example/a.css', 'site.css', '/a.js', '/a"b.css', 3]) assert.throws(() => createSite({ ...CMS, style }, CONFIG), /"style" is the address/, String(style));
});

test('mistakes in the settings are named', () => {
  assert.throws(() => createSite({ ...CMS, show: { plants: ['beds'] } }, CONFIG), /"show" has "beds"/); assert.throws(() => createSite({ ...CMS, show: { plants: 'bed' } }, CONFIG), /needs a list/); assert.throws(() => createSite({ ...CMS, show: { x: [] } }, CONFIG), /"x", which isn't/);
  const but = (i, more) => ({ ...CONFIG, collections: CONFIG.collections.map((c, n) => (n === i ? { ...c, ...more } : c)) });
  assert.throws(() => createSite(CMS, but(1, { folder: undefined, foldr: 'plants' })), /"plants" needs a folder.*It has "foldr"/);
  assert.match(createSite(CMS, but(1, { fields: [field('title'), field('bed', 'selct')] , }) && { ...but(1, { fields: [...CONFIG.collections[1].fields, field('row', 'selct')] }) }).advice.join(), /"row" has the widget "selct"/);
  // Two kinds with one place for their lists: one list, and no clash.
  assert.deepEqual(built({ addresses: { ...CMS.addresses, plants: '/news/{slug}/' } }).problems, []); assert.equal(listsOf(createSite({ ...CMS, addresses: { ...CMS.addresses, plants: '/news/{slug}/' } }, CONFIG).collections).filter(([to]) => to === '/news/').length, 1);
});

test('a field left empty, or with something that isn\'t there, is pointed out', () => {
  const plants = createSite(CMS, CONFIG).collection('plants'), wrong = front => wrongFields({ collection: plants, entry: readEntry(plants, md(front)), has: (c, slug) => c === 'people' && slug === 'rosa' });
  assert.deepEqual(wrong('title: A\nbed: s\nkeeper: [rosa]'), []); assert.match(wrong('bed: Moon').join(), /Title is empty.*Bed has "Moon", which isn't one of its choices: North, s/); assert.match(wrong('title: A\nkeeper: [rosa, tam]').join(), /^Keeper names "tam", which isn't there\.$/);
});
