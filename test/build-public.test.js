// The public pages, feeds, and lists: odd text and odd entries still make sound, readable ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { article, build, page } from './small-site.js';
import { minutesFor } from '../src/content/markdown.js';

const excerptOf = body => /<meta name="description" content="([^"]*)"/.exec(article(body).x)[1], theme = fs.readFileSync(new URL('../src/site/public/theme.css', import.meta.url), 'utf8');
/** Every tag that opens is closed, in order, and no link is in a link. */
function sound(page) {
  const open = [];
  for (const [, end, tag] of page.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/g)) { if (/^(?:meta|link|img|br|hr|input|wbr)$/.test(tag)) continue; if (end) assert.equal(open.pop(), tag); else { assert.ok(tag !== 'a' || !open.includes('a'), 'a link in a link'); open.push(tag); } }
  assert.deepEqual(open, []);
}

test('a menu item for a hidden page is left out with a note, and stops nothing', () => {
  const b = build({ 'content/settings/site.yml': 'title: Kelp\nmenu: [/articles/, /about/]\n', 'content/pages/about.md': page('title: About\ndraft: true') });
  assert.deepEqual(b.problems, []); assert.match(b.notes.join(), /menu's "[^"]*" isn't a page everyone can see/);
});

test('characters XML can\'t hold are left out of the feed and the sitemap', () => {
  const b = article('One\u0001two\u000b and \ufffe three.', 'subtitle: "a\\u0002b"');
  for (const f of ['/feed.xml', '/sitemap.xml']) assert.doesNotMatch(b.files.get(f), /[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u, f);
});

test('an excerpt is plain words, cut at a whole word or a whole character', () => {
  assert.match(excerptOf('A \\*star\\* &amp; more at <https://p.example/a>.'), /^A \*star\* &amp; more at https:\/\/p\.example\/a\.$/);
  const long = excerptOf('harbour '.repeat(60)); assert.match(long, /harbour…$/); assert.ok(long.length <= 182);
  const wide = excerptOf('𠮷'.repeat(400)); assert.match(wide, /^𠮷+…$/u); assert.ok([...wide].length > 100);
});

test('titles and text say which way they run', () => {
  const { x, at } = article('مرحبا'); assert.match(x, /<hgroup dir="auto"><h1>/); assert.match(x, /<div dir="auto"><div class="prose">/); assert.match(at('/articles/'), /<a href="\/articles\/x\/" dir="auto">/);
});

test('wide code and tables scroll by themselves, with the keyboard too, and a table stays a table', () => {
  const { x } = article('```\ncode\n```\n\n| Port | Depth |\n|---|---|\n| 1 | 2 |');
  assert.match(x, /<pre tabindex="0" role="group" aria-label="Code">/); assert.match(x, /<div class="scroll" tabindex="0" role="region" aria-label="Table: Port, Depth"><table>/);
  assert.doesNotMatch(theme, /table \{[^}]*display: block/); assert.match(theme, /\.scroll \{ overflow-x: auto/); assert.match(theme, /\.prose[^{}]*\{ overflow-wrap: anywhere; \}/);
});

test('a figure in code is only shown, and code left open ends with its part', () => {
  const { x, copies } = article('```\n{figure /uploads/x.jpg | alt:"A"}\n```\n\n`{figure /uploads/y.jpg | alt:"B"}`'); assert.doesNotMatch(x, /<figure class="figure"/); assert.match(x, /\{figure \/uploads\/x\.jpg/); assert.equal([...copies.keys()].some(k => /[xy]\.jpg/.test(k)), false);
  for (const body of ['{break section | columns:2}\n\nTwo\n\n```\nopen', '{break section | columns:2}\n\nTwo\n\n<div>', '- a\n\n{break section | columns:2}\n\n~~~\nb']) sound(article(body).x);
});

test('no heading takes an id the page uses, and one with accents keeps its letters', () => {
  const { x } = article('## Main\n\n## Search\n\n## Found\n\n## Results\n\n## Account\n\n## Crème brûlée\n\n## High water'), ids = [...x.matchAll(/\sid="([^"]*)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length); assert.ok(ids.includes('main-2') && ids.includes('creme-brulee') && ids.includes('high-water'));
});

test('a caption is one line, whatever it starts with', () => {
  assert.match(article('{figure https://p.example/a.jpg | alt:"x" | caption:"1910. The mask"}').x, /<figcaption>1910\. The mask\s*<\/figcaption>/);
  assert.match(article('{table title:"# Depths"}\n| a |\n|---|\n| 1 |\n{/table}').x, /<\/strong> # Depths<\/figcaption>/);
});

test('reference links work in every part, and a private part\'s stay in it', () => {
  const b = article('Read the [tables][t] and [notes][n].\n\n{only members}\nAnd [tables][t], [notes][n].\n\n[n]: https://p.example/private\n{end only}\n\nMore [tables][t].\n\n[t]: https://p.example/tables');
  assert.equal(b.x.match(/href="https:\/\/p\.example\/tables"/g).length, 2); assert.doesNotMatch(b.x, /p\.example\/private/);
  const fuller = b.at('/members/articles/x/'); assert.equal(fuller.match(/href="https:\/\/p\.example\/tables"/g).length, 3); assert.equal(fuller.match(/href="https:\/\/p\.example\/private"/g).length, 1); assert.deepEqual(b.leaks(), []);
});

test('an unlisted entry with a part for members is in no list, theirs included', () => {
  const b = article('Hi.\n\n{only members}\nFor members.\n{end only}', 'visibility: unlisted'); assert.ok(b.at('/members/articles/x/')); assert.doesNotMatch(b.at('/members/'), /articles\/x\//);
  assert.match(article('Hi.\n\n{only members}\nFor members.\n{end only}').at('/members/'), /articles\/x\//);
});

test('a feed names an author, has whole addresses, and leaves out what has no date', () => {
  const b = article('[a](//cdn.example/x) ![b](//cdn.example/y.png) [c](../y/)', '', { 'content/articles/y.md': page('title: Undated') }), feed = b.files.get('/feed.xml');
  assert.match(feed, /<\/updated><author><name>Kelp<\/name><\/author>/); for (const to of ['https://cdn.example/x', 'https://cdn.example/y.png', 'https://example.org/articles/y/']) assert.ok(feed.includes(`&quot;${to}&quot;`), to);
  assert.doesNotMatch(feed, /1970|Undated/); assert.ok(b.at('/articles/y/'));
});

test('citations: a made-up token crashes nothing, and none makes a link in a link', () => {
  assert.match(article('[cite0](javascript:x)x5x and [cite0](javascript:x)x').x, /x5x/);
  const { x } = article('[See {cite marsh-1987-tides} here](https://p.example/)'); sound(x); assert.match(x, /<a href="https:\/\/p\.example\/">See \(Marsh 1987\) here<\/a>/);
});

test('unfinished markup and many series take no time', () => {
  const quick = (make, what) => { const from = performance.now(); make(); assert.ok(performance.now() - from < 3000, what); };
  for (const bit of ['{figure ', '{a', '{table ', '{cite ']) quick(() => article(bit.repeat(35000)), bit);
  const files = {}; for (let i = 0; i < 1000; i++) files[`content/articles/a${i}.md`] = page(`title: A${i}\npublished: 2026-12-01`);
  for (let i = 0; i < 400; i++) files[`content/series/s${i}.md`] = page(`title: S${i}\nparts: [${Array.from({ length: 10 }, (_, j) => `a${(i * 7 + j) % 1000}`).join(', ')}]`);
  quick(() => build(files), 'series');
});

test('small faults in names: a role, someone gone, and the menu', () => {
  const { x } = article('Hi.', 'authors: [pat, june]', { 'content/people/pat.yml': 'name: Pat Example\nbio: Counts seals.\n', 'content/people/june.yml': 'name: June Example\ndraft: true\n' });
  assert.doesNotMatch(x, /<\/a>, <\/p>/); assert.doesNotMatch(x, /june/i); assert.match(x, /Pat Example/);
  const menu = build({ 'content/settings/site.yml': 'title: Kelp\nmenu: [/fund/, /about/]\n', 'content/pages/fund.md': page('title: The Kelp'), 'content/pages/about.md': page('title: About Kelp') }).at('/');
  assert.match(menu, /<a href="\/fund\/"[^>]*>The Kelp<\/a>/); assert.match(menu, /<a href="\/about\/"[^>]*>About<\/a>/);
});

test('reading time counts characters where words have no spaces', () => { assert.equal(minutesFor('潮'.repeat(5000)), 10); assert.equal(minutesFor('word '.repeat(2200)), 10); });

test('what a link leads to can be read on its highlight, in the light theme', () => {
  const colour = name => new RegExp(`--${name}:\\s*(?:light-dark\\()?#([0-9a-f]{6})`, 'i').exec(theme)[1].match(/../g).map(x => parseInt(x, 16)), light = c => c.map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const paper = colour('paper'), accent = colour('accent'), shares = [...theme.matchAll(/:target[^{]*\{[^}]*var\(--accent\) (\d+)%/g)].map(m => m[1] / 100); assert.ok(shares.length);
  for (const share of shares) for (const ink of [accent, colour('soft')]) { const under = paper.map((p, i) => p * (1 - share) + accent[i] * share), [a, b] = [light(ink), light(under)].sort((x, y) => y - x); assert.ok((a + 0.05) / (b + 0.05) >= 4.5, String(share)); }
});

test('the way into a private area comes from the site, not from a group called members', () => { const script = fs.readFileSync(new URL('../src/site/public/site.js', import.meta.url), 'utf8'); assert.doesNotMatch(script, /'members'|\/members\//); });
