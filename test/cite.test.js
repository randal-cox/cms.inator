import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { CITE, citeThis, createCite, readCite } from '../src/content/cite.js';
import { readEntry } from '../src/content/entries.js';
import { buildSite } from '../src/site/build.js';
import { options, works } from '../demo/site/cms/host.js';
import { readSite } from '../tools/read-site.js';

const cite = createCite([{ id: 'marsh-1987', note: 'Marsh 1987', title: 'Tides', url: 'https://example.org/m' }, { id: 'bad', note: 'Bad 2001', reference: '<img src=x onerror=1>', url: 'javascript:alert(1)' }]);
const said = m => cite(m).text;

test('a marker is read the way the editor writes it', () => {
  let block; const window = { DRAFT_WORKS: [], CMS: 1 };
  vm.runInNewContext(fs.readFileSync('vendor/draft-inator/blocks/citation.js', 'utf8'), { window, CMS: { registerEditorComponent: b => { block = b; } } });
  for (const m of ['{cite a-1}', '{cite a-1 | cue:"Bell 1992" | locator:12}', '{cite a-1 | note:"Old" | cue:"New"}', '{cite a-1 | cue:"New" | note:"Old"}', '{cite a-1 | note:"Bell 1992" | locator:12 | tags:x,y; b-2 | prefix:"see; also" | form:narrative}', '{cite local:list | note:"A \\"quoted\\" 1990"}', '{ cite\n  a-1 note:"Two words" locator:"pp. 4–6"\n}', '{cite a | note:"x\\{y\\}" | unresolved:yes | locator:3}']) {
    const inside = [...m.matchAll(CITE)][0][1], theirs = JSON.parse(JSON.stringify(block.fromBlock(block.pattern.exec(m)).items));
    // One written with note: is marked as old, and saving it in the editor puts that right, as the check says it does.
    const ours = readCite(inside), saved = block.toBlock(block.fromBlock(block.pattern.exec(m))); assert.equal(ours.some(c => c.old), /note:/.test(m), m); assert.doesNotMatch(saved, /note:/, saved);
    assert.deepEqual(ours.map(({ old, ...c }) => c), theirs.map(({ work, cue, locator, prefix, form }) => ({ id: work, cue, locator, prefix, form })), m);
  }
});

test('a long run of spaces doesn\'t hold it up, and spaces are read as before', () => {
  // The block's own pattern takes minutes for this, so a stray paste could have stopped a page or a build.
  const at = performance.now(); for (const s of [' '.repeat(50_000), ' a'.repeat(25_000), `a${' '.repeat(50_000)}`, `a${'\n'.repeat(50_000)}b`]) assert.equal([...`{cite ${s}`.matchAll(CITE)].length, 0); assert.ok(performance.now() - at < 1000);
  for (const [m, inside] of [['{cite a }', 'a'], ['{ cite  a  b\n}', 'a  b'], ['{cite a \\ }', 'a \\ '], ['{cite "a \\} b" }', '"a \\} b"'], ['{cite }', '']]) assert.equal([...m.matchAll(CITE)][0][1], inside, m);
});

test('each way a citation can read', () => {
  assert.equal(said('{cite marsh-1987 | locator:12}'), '(Marsh 1987, p. 12)'); assert.equal(said('{cite marsh-1987 | locator:4-6}'), '(Marsh 1987, pp. 4–6)'); assert.equal(said('{cite marsh-1987 | locator:"ch. 2"}'), '(Marsh 1987, ch. 2)');
  assert.equal(said('{cite marsh-1987 | form:narrative | locator:12}'), 'Marsh (1987, p. 12)'); assert.equal(said('{cite marsh-1987 | form:author-only}'), 'Marsh');
  assert.equal(said('{cite marsh-1987 | form:suppress-author}'), '(1987)'); assert.equal(said('{cite marsh-1987 | form:suppress-year}'), '(Marsh)');
  assert.equal(said('{cite marsh-1987 | prefix:see; new-1 | note:"Fen and Low 2001a"}'), '(see Marsh 1987; Fen and Low 2001a)'); assert.equal(said('{cite marsh-1987; marsh-1987 | form:narrative}'), '(Marsh 1987); Marsh (1987)');
  assert.equal(said('{cite nobody}'), '(nobody)', 'a work we don\'t have keeps its words, or its id'); assert.equal(said('{cite endnote}'), ''); assert.equal(said('{cite list x}'), ''); assert.equal(said('{cite list-2001}'), '(list-2001)');
  assert.equal(cite('{cite marsh-1987}').works[0].html, 'Marsh 1987. Tides. <a href="https://example.org/m">Find it</a>');
});

test('nothing in a citation can become markup', () => {
  const c = cite('{cite bad; "x\\" onclick=1" | note:"<b>1</b> 1990" | prefix:"<i>" | locator:"<u>"}');
  assert.ok(!/<(img|b|i|u)\b|javascript:|onclick=1"/.test(c.html + c.works.map(w => w.html).join())); assert.match(c.works[1].anchor, /^source-[\p{L}\p{N}-]+$/u);
});

const s = readSite('demo'), of = s.site.collections.find(c => c.name === 'articles');
const build = (body = '', fields = '', o = {}) => buildSite({ ...s, entries: [...s.entries, { collection: of, slug: 'odd', entry: readEntry(of, `---\ntitle: Odd\n${fields}\n---\n${body}`) }], render: options.render, works, now: Date.UTC(2026, 11, 23), origin: 'https://example.org', ...o });

test('an article lists its sources, and one page lists them all', () => {
  const { files, problems } = build(); assert.deepEqual(problems, []);
  const tide = files.get('/articles/reading-the-tide/index.html'), all = files.get('/sources/index.html');
  assert.match(tide, /<a class="cite" href="#source-marsh-1987-tides">Marsh 1987<\/a>, p\. 41\)/); assert.equal(tide.match(/<li id="source-marsh/g).length, 1, 'cited twice, listed once'); assert.ok(tide.indexOf('id="source-marsh') < tide.indexOf('id="source-pell'));
  assert.match(all, /href="\/articles\/reading-the-tide\/#source-marsh-1987-tides">Reading the tide/); assert.match(files.get('/sitemap.xml'), /\/sources\//);
  assert.ok(!all.includes('Dunnock') && !files.get('/search.json').includes('Dunnock'), 'what only a restricted article cites isn\'t told'); assert.match(files.get('/studio/articles/studio-notes-on-blue/index.html'), /Dunnock/);
  assert.match(files.get('/feed.xml'), /\(see Pell 1931, pp\. 11–14; Marsh 1987\)/); assert.ok(![...files.values()].some(t => t.includes('{cite')));
  assert.match(JSON.parse(files.get('/search.json')).find(e => e.url.includes('reading-the-tide')).text, /appointment \(Marsh 1987, p\. 41\)\./);
});

test('a citation in a caption, in code, and in a picture\'s description', () => {
  const page = build('Text {cite marsh-1987-tides}.\n\n{figure /uploads/a-day-of-tide-1600x1000-730eddabba09c3c4.png | caption:"After {cite quill-2004-harbours | form:narrative}"}\n\n`{cite pell-1931-clock}`\n\n![by {cite venn-1958-islands}](/uploads/a-day-of-tide-1600x1000-730eddabba09c3c4.png)').files.get('/articles/odd/index.html').split('<div class="prose">')[1];
  assert.match(page, /<figcaption>After <a class="cite" href="#source-quill-2004-harbours">Quill<\/a> \(2004\)/); assert.match(page, /<code>\{cite pell-1931-clock\}<\/code>/); assert.match(page, /alt="by \(Venn 1958\)"/);
  assert.deepEqual([...page.matchAll(/<li id="(source-[^"]+)/g)].map(m => m[1]), ['source-marsh-1987-tides', 'source-quill-2004-harbours'], 'only what the page really cites');
});

test('a site can bring its own way of citing, and one that cites nothing has no page for it', () => {
  const own = m => ({ html: '<sup>1</sup>', text: '1', works: [{ id: 'w', anchor: 'source-w', sort: 'w', html: 'Mine' }] });
  assert.match(build('x {cite w}', '', { cite: own }).files.get('/articles/odd/index.html'), /x <sup>1<\/sup>[\s\S]*<li id="source-w"><span class="ref">Mine/);
  const none = buildSite({ ...s, entries: s.entries.filter(e => e.collection.name === 'settings'), render: options.render, works, now: 0, origin: 'https://example.org' }).files;
  assert.ok(!none.has('/sources/index.html') && !none.get('/index.html').includes('/sources/'));
});

test('how to cite an article, in words and in BibTeX, with nothing that breaks either', () => {
  const a = { title: 'Mud & 100% {salt}', authors: ['Ann Bee', 'Cy Dee', 'Eli Fox'], site: 'Low Water', at: Date.UTC(2026, 11, 9), address: 'https://example.org/articles/mud/', slug: 'mud' }, r = citeThis(a);
  assert.equal(r.text, 'Ann Bee, Cy Dee, and Eli Fox. “Mud & 100% {salt}.” Low Water, 9 December 2026. https://example.org/articles/mud/');
  assert.ok(r.bibtex.startsWith('@article{mud,') && r.bibtex.includes('title = {{Mud \\& 100\\% \\{salt\\}}}') && r.bibtex.includes('author = {{Ann Bee} and {Cy Dee} and {Eli Fox}}') && r.bibtex.includes('date = {2026-12-09}'), r.bibtex);
  assert.equal(citeThis({ ...a, title: 'Why?', authors: [], at: null }).text, '“Why?” Low Water. https://example.org/articles/mud/'); assert.ok(!/author|year|date/.test(citeThis({ ...a, authors: [], at: null }).bibtex));
});

test('citing and keeping are offered on public pages, and never on restricted or unlisted ones', () => {
  const s = readSite('demo'), { files } = buildSite({ ...s, render: options.render, works, now: Date.UTC(2026, 11, 23), origin: 'https://example.org' });
  const fog = files.get('/articles/a-short-history-of-fog/index.html'); assert.match(fog, /<body data-keep/); assert.match(fog, /Wren Halloran\. “A short history of fog\.” Low Water, 9 December 2026\. https:\/\/example\.org\/articles\/a-short-history-of-fog\//);
  for (const [p, t] of files) if (p.endsWith('.html') && (s.groups.gatesFor(p).length || p.includes('press-notes'))) assert.ok(!/data-keep|class="cite-this"/.test(t), p);
});
