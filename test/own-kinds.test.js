// Kinds of entry a site adds itself, and usual ones it calls something else: they have pages of their own, and nothing private in them is named elsewhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGroups } from '../src/content/groups.js';
import { createSite } from '../src/content/site-file.js';
import { readEntry } from '../src/content/entries.js';
import { wrongFields } from '../src/content/fields.js';
import { findLeaks } from '../src/content/leaks.js';
import { listsOf } from '../src/content/menu.js';
import { wantsBuild } from '../src/server/due.js';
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
const roles = createGroups({ admins: { label: 'Admins', may: ['manage-people'], includes: ['shed'] }, shed: { label: 'Shed', gate: '/shed/' } });
const md = (front, text = 'Some words.') => `---\n${front}\n---\n\n${text}\n`;
const FILES = {
  'news/hello.md': md('title: Hello\npublished: 2026-11-01\nauthors: [rosa]\ntags: [green]'),
  'plants/kale.md': md('title: Kale\nbed: s\nplanted: 2027-05-01\nedible: true\nsecret: BURIED\nkeeper: [rosa, hidden]\nnear: [leek, log]\ntags: [green]', 'Hardy.\n\n{access shed}\n\nKEYHOLE.\n\n{access end}'),
  'plants/leek.md': md('title: Leek'), 'plants/log.md': md('title: QUIXOTIC log\nbed: North\nnear: [kale]\nvisibility: [shed]'), 'plants/odd.md': md('title: Unlisted fern\nvisibility: unlisted'),
  'tags/green.md': md('title: Green'), 'people/rosa.yml': 'name: Rosa Blum\n', 'people/hidden.yml': 'name: ZEBEDEE\nvisibility: [shed]\n', 'pages/about.md': md('title: About')
};
function built(cms = {}, files = {}, config = CONFIG, groups = roles) {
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

test('events: coming up, then past, with their days, and the site asks to be built when one is over', () => {
  const fields = [field('title'), field('date', 'datetime'), field('venue'), field('visibility'), field('draft', 'hidden')], config = { ...CONFIG, collections: [...CONFIG.collections, { name: 'concerts', label: 'Concerts', folder: 'concerts', fields }] };
  const cms = { events: { concerts: 'date' }, show: { ...CMS.show, concerts: ['venue'] }, addresses: { ...CMS.addresses, concerts: '/concerts/{slug}/' } }, on = (title, date, more = '') => md(`title: ${title}\ndate: ${date}\nvenue: Hall${more}`);
  const files = { 'concerts/a.md': on('Spring', '2027-04-17'), 'concerts/b.md': on('Tonight', '2026-12-24'), 'concerts/c.md': on('Old', '2025-05-01'), 'concerts/d.md': on('PRIVATEER', '2026-12-01', '\nvisibility: [shed]'), 'concerts/e.md': on('HELD', '2026-12-01', '\ndraft: true') };
  const out = built(cms, files, config), list = out.files.get('/concerts/index.html'), front = out.files.get('/index.html');
  assert.deepEqual([out.problems, out.leaks, out.site.advice], [[], [], []]);
  assert.match(list, /Coming up[\s\S]*Tonight[\s\S]*Spring[\s\S]*17 April 2027 · Hall[\s\S]*Past[\s\S]*Old/); assert.match(front, /Coming up[\s\S]*Tonight[\s\S]*Spring/); assert.doesNotMatch(front, />Old</);
  for (const [p, text] of out.files) { assert.ok(!text.includes('HELD'), p); if (!p.startsWith('/shed/')) assert.ok(!text.includes('PRIVATEER'), p); }
  const asks = (builtAt, now) => wantsBuild({ site: out.site, entries: out.entries.map(e => ({ collection: e.collection.name, slug: e.slug, text: e.text })), builtAt, now });
  assert.equal(asks(Date.UTC(2026, 11, 24, 12), Date.UTC(2026, 11, 25)), true); assert.equal(asks(Date.UTC(2026, 11, 25, 1), Date.UTC(2026, 11, 25, 2)), false);
  assert.throws(() => built({ ...cms, events: { concerts: 'venue' } }, files, config), /"events" says "venue"/); assert.throws(() => built({ ...cms, dates: { concerts: 'date' } }, files, config), /can't be both/);
});

test('fields shown, and lists by tag and person, name only what each reader may see', () => {
  const both = createGroups({ admins: { label: 'Admins', may: ['manage-people'], includes: ['shed', 'attic'] }, shed: { label: 'Shed', gate: '/shed/' }, attic: { label: 'Attic', gate: '/attic/' } });
  const files = { 'plants/log.md': md('title: SHEDLOG\nnear: [box, odd, soon, kale]\nvisibility: [shed]\ntags: [green]\nkeeper: [rosa]\nimage: /uploads/log.jpg'), 'plants/box.md': md('title: ATTICBOX\nvisibility: [attic]\nnear: [log]'), 'plants/soon.md': md('title: SOONEST\npublished: 2027-03-01'), 'plants/bin.md': md('title: BINNED\ntrashed: 2026-01-01'), 'plants/kale.md': md('title: Kale\nnear: [log, box, odd, soon, bin]\nkeeper: [hidden]') };
  const config = { ...CONFIG, collections: CONFIG.collections.map(c => (c.name === 'plants' ? { ...c, fields: [...c.fields, field('published', 'datetime')] } : c)) }, out = built({ dates: undefined }, files, config, both);
  assert.deepEqual([out.problems, out.leaks], [[], []]);
  const may = { SHEDLOG: '/shed/', ATTICBOX: '/attic/', 'uploads/log.jpg': '/shed/' };
  for (const [p, text] of out.files) { for (const [word, gate] of Object.entries(may)) if (!p.startsWith(gate)) assert.ok(!text.includes(word), `${p}: ${word}`); for (const w of ['SOONEST', 'BINNED']) assert.ok(!text.includes(w), `${p}: ${w}`); assert.doesNotMatch(text, /undefined|\[object|NaN/, p); if (!p.includes('/odd/')) assert.ok(!text.includes('Unlisted fern'), p); }
  for (const p of out.copies.keys()) assert.ok(p.startsWith('/shed/'), p);
});

test('a slip in the settings is told from a setting we don\'t know', () => {
  const slip = more => createSite(CMS, { ...CONFIG, collections: CONFIG.collections.map(c => (c.name === 'plants' ? { ...c, ...more } : c)) }).advice.join('\n'), plants = CONFIG.collections[1];
  const { label, ...rest } = plants; assert.match(createSite(CMS, { ...CONFIG, collections: CONFIG.collections.map(c => (c === plants ? { ...rest, lable: 'P' } : c)) }).advice.join(), /"lable" isn't a setting. Is it meant to be "label"/);
  assert.match(slip({ fields: [...plants.fields, field('size', 'select', { option: ['a'] })] }), /"option" isn't.*"options"[\s\S]*no options/); assert.match(slip({ fields: [...plants.fields, field('by', 'relation', { collection: 'persons' })] }), /no collection called "persons"/); assert.equal(slip({ frobnicate: 1 }), '');
  const c = createSite(CMS, CONFIG).collection('plants'); assert.match(wrongFields({ collection: c, entry: readEntry(c, md('title: A\nplanted: 17 April 2027')) }).join(), /"17 April 2027" can't be read as a date.*2026-12-24/);
});
