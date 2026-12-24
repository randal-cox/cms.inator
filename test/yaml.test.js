// Front matter edited without disturbing anything else (src/editor/yaml.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readYaml, splitComment, writeYaml, readFrontMatter, writeFrontMatter } from '../src/content/yaml.js';
import { splitFrontMatter } from '../src/content/frontmatter.js';
import { parseYaml } from '../src/content/yaml-tree.js';

const doc = `# Written by hand; keep this comment.
title: Masks in ritual
subtitle: "On thresholds: a note"
slug: 'masks-in-ritual'
order: 3
featured: true
published: 2026-11-21
excerpt:   A short summary   # trailing comment stays
tags: [ritual, masks, "rites, of passage"]
authors:
  - ann-cox
  - ben-ito
topics:
- ritual-theory
bio: |
  First line.

  Second paragraph.
seo:
  title: Masks
  description: A nested map the editor keeps as is.
gallery:
  - src: a.png
    alt: A
empty:
`;

test('reading: values, types, and what is editable', () => {
  const { values, editable, order } = readYaml(doc);
  assert.deepEqual(order, ['title', 'subtitle', 'slug', 'order', 'featured', 'published', 'excerpt', 'tags', 'authors', 'topics', 'bio', 'seo', 'gallery', 'empty']);
  assert.equal(values.title, 'Masks in ritual');
  assert.equal(values.subtitle, 'On thresholds: a note');
  assert.equal(values.slug, 'masks-in-ritual');
  assert.equal(values.order, 3);
  assert.equal(values.featured, true);
  assert.equal(values.published, '2026-11-21');
  assert.equal(values.excerpt, 'A short summary');
  assert.deepEqual(values.tags, ['ritual', 'masks', 'rites, of passage']);
  assert.deepEqual(values.authors, ['ann-cox', 'ben-ito']);
  assert.deepEqual(values.topics, ['ritual-theory']);
  assert.equal(values.bio, 'First line.\n\nSecond paragraph.\n');
  assert.equal(values.empty, null);
  assert.equal(editable.seo, false);
  assert.equal(editable.gallery, false);
  assert.ok(!('seo' in values));
});

test('no change gives back every byte', () => {
  assert.equal(writeYaml(doc, {}), doc);
  const { values } = readYaml(doc);
  assert.equal(writeYaml(doc, values), doc, 'writing the same values changes nothing');
});

test('one change touches only that key\'s line', () => {
  const out = writeYaml(doc, { title: 'Masks and thresholds' });
  assert.equal(out, doc.replace('title: Masks in ritual', 'title: Masks and thresholds'));
});

test('each key keeps its style: quotes, comments, flow and block lists', () => {
  let out = writeYaml(doc, { subtitle: 'New: subtitle', slug: 'masks', excerpt: 'Shorter' });
  assert.ok(out.includes('subtitle: "New: subtitle"\n'), 'double quotes stay');
  assert.ok(out.includes("slug: 'masks'\n"), 'single quotes stay');
  assert.ok(out.includes('excerpt:   Shorter # trailing comment stays\n'), 'spacing and comment stay');
  out = writeYaml(doc, { tags: ['ritual', 'masks'], authors: ['ann-cox'], topics: ['ritual-theory', 'liminality'] });
  assert.ok(out.includes('tags: [ritual, masks]\n'), 'a flow list stays a flow list');
  assert.ok(out.includes('authors:\n  - ann-cox\nbio:') || out.includes('authors:\n  - ann-cox\ntopics:'), 'a block list stays a block list, same indent');
  assert.ok(out.includes('topics:\n- ritual-theory\n- liminality\n'), 'compact block lists keep their compact form');
  assert.equal(out.split('\n').filter(l => l.startsWith('#')).length, 1, 'the comment line is still there');
});

test('text blocks, adding, and removing', () => {
  let out = writeYaml(doc, { bio: 'One line only.\n' });
  assert.ok(out.includes('bio: |\n  One line only.\nseo:'));
  out = writeYaml(doc, { visibility: 'members', excerpt: undefined });
  assert.ok(!out.includes('excerpt:'), 'removed');
  assert.ok(out.endsWith('empty:\nvisibility: members\n'), 'new keys go at the end');
  assert.equal(writeYaml(out, { visibility: undefined, excerpt: 'A short summary' }).includes('excerpt: A short summary\n'), true);
});

test('values that would read as something else are quoted', () => {
  const out = writeYaml('a: x\n', { a: 'true', b: '1992', c: 'see: this', d: '#tag', e: 'plain words', f: 12, g: false, h: null });
  assert.equal(out, 'a: "true"\nb: "1992"\nc: "see: this"\nd: "#tag"\ne: plain words\nf: 12\ng: false\nh: null\n');
  assert.equal(readYaml(out).values.b, '1992', 'and read back as written');
});

test('what the editor keeps as is can not be changed by mistake, and survives other changes', () => {
  assert.throws(() => writeYaml(doc, { seo: { title: 'x' } }), /keeps as is/);
  const out = writeYaml(doc, { title: 'X' });
  assert.ok(out.includes('seo:\n  title: Masks\n  description: A nested map the editor keeps as is.\ngallery:\n  - src: a.png\n    alt: A\n'));
});

test('line endings and a missing final newline are kept', () => {
  const crlf = 'title: A\r\ntags: [x]\r\n';
  assert.equal(writeYaml(crlf, { title: 'B' }), 'title: B\r\ntags: [x]\r\n');
  assert.equal(writeYaml(crlf, { order: 1 }), 'title: A\r\ntags: [x]\r\norder: 1\r\n');
  assert.equal(writeYaml('title: A', { title: 'B' }), 'title: B');
});

test('front matter blocks keep their delimiters; none becomes a new block', () => {
  const fm = '---\ntitle: A\n---\n';
  assert.deepEqual({ ...readFrontMatter(fm).values }, { title: 'A' });
  assert.equal(writeFrontMatter(fm, { title: 'B' }), '---\ntitle: B\n---\n');
  assert.equal(writeFrontMatter(fm, {}), fm);
  assert.equal(writeFrontMatter('', { title: 'New' }), '---\ntitle: New\n---\n');
  assert.equal(writeFrontMatter('', {}), '');
  assert.equal(writeFrontMatter('﻿---\r\ntitle: A\r\n...\r\n', { title: 'B' }), '﻿---\r\ntitle: B\r\n...\r\n');
});

test('a field may have any name, even one every object has', () => {
  const t = 'title: Tower\nconstructor: Lind and Sons\n__proto__: x\n', { values, editable } = readYaml(t);
  assert.equal(writeYaml(t, { title: 'The tower' }), t.replace('Tower', 'The tower')); assert.equal(values.constructor, 'Lind and Sons'); assert.equal(values.__proto__, 'x');
  for (const o of [readYaml('a: 1\n'), readFrontMatter('')]) for (const k of ['constructor', 'toString', '__proto__']) { assert.equal(o.values[k], undefined, k); assert.equal(o.editable[k], undefined, k); }
  assert.equal(editable.constructor, true); assert.equal(writeYaml(t, { constructor: 'Lind' }), t.replace('Lind and Sons', 'Lind'));
});

test('changing a list leaves its other items as they were written', () => {
  const t = 'tags:\n  - boats # the main one\n  - "maps"\n  - \'fog\'\n', set = (text, tags) => writeYaml(text, { tags });
  assert.equal(set(t, ['boats', 'maps', 'fog', 'night']), t + '  - night\n'); assert.equal(set(t, ['fog', 'boats']), "tags:\n  - 'fog'\n  - boats # the main one\n", 'wherever they go');
  assert.equal(set(t, ['ships', 'maps', 'fog']), t.replace('boats', 'ships'), 'one changed for another is written like it');
  assert.equal(set('tags: ["maps", 1.10, \'a, b\']\n', ['maps', '1.1', 'a, b', 'night']), 'tags: ["maps", 1.10, \'a, b\', night]\n');
  assert.equal(set('tags: [1]\n', ['1']), 'tags: ["1"]\n', 'when that is the change, it\'s made');
  assert.equal(set('tags:\n  - a\n', []), 'tags: []\n'); assert.deepEqual(readYaml('tags: []\n').values.tags, []);
  assert.equal(set('tags:\n  -\n  - boats\n', ['boats', 'maps']), 'tags:\n  - boats\n  - maps\n');
});

test('text that would read as something else is quoted in a list; a date field keeps a plain date', () => {
  const words = ['1.10', '1.', '1:30', '1_000', '0x1F', '.5', 'true', 'No', 'y', 'null', '~', '2026-12-24', '2026-12-24T10:00:00Z', '12e3', '-.inf'];
  for (const w of words) for (const t of ['tags: []\n', 'tags:\n  - a\n']) { const out = writeYaml(t, { tags: ['a', w] }); assert.ok(out.includes(JSON.stringify(w)), out); assert.deepEqual(readYaml(out).values.tags, ['a', w]); }
  assert.equal(writeYaml('published: 2026-12-01\n', { published: '2026-12-24' }), 'published: 2026-12-24\n'); assert.equal(writeYaml('', { published: '2026-12-24' }), 'published: 2026-12-24\n');
  assert.equal(writeYaml('title: Fog\n', { title: '2026-12-24' }), 'title: "2026-12-24"\n');
});

test('what can\'t be seen is escaped, however the value was quoted', () => {
  for (const c of ['\u2028', '\u2029', '\r', '\u0085', '\u000b', '\0', '\ufeff', '\ud800']) for (const old of ['Fog', "'Fog'", '"Fog"', '|\n  Fog']) {
    const v = `Fog${c}and rain`, out = writeYaml(`title: ${old}\n`, { title: v }); assert.ok(/^title: "Fog\\[ur0-9a-f]+and rain"\n$/.test(out), JSON.stringify(out)); assert.equal(readYaml(out).values.title, v);
  }
  assert.equal(readYaml('a: "\\e\\N\\_"\n').values.a, '\x1b\u0085\u00a0');
});

test('a quote mark opens a value only where one starts', () => {
  assert.equal(readYaml("title: Ada's boat # working title\n").values.title, "Ada's boat"); assert.equal(writeYaml("title: Ada's boat # working title\n", { title: 'Fog' }), 'title: Fog # working title\n');
  assert.deepEqual(readYaml("tags: [Ada's, 'b, c', 'it''s, so'] # d\n").values.tags, ["Ada's", 'b, c', "it's, so"]);
  for (const [line, body] of [['a: "x # y" # z', 'a: "x # y"'], ["- 'x # y' # z", "- 'x # y'"], ['a: [b, "c # d"] # z', 'a: [b, "c # d"]'], ['a: {b: \'c # d\'} # z', "a: {b: 'c # d'}"], ['Said, "x # y"', 'Said, "x']]) assert.equal(splitComment(line)[0], body);
  assert.deepEqual(parseYaml("a: [b,\n  c, \"d # e\"]\nb: Ada's # f\nc: |\n  [x\nd: say, 'y # z\n"), { a: ['b', 'c', 'd # e'], b: "Ada's", c: '[x\n', d: "say, 'y" });
});

test('every file of the demo comes back unchanged, and so do its lists after a change is undone', () => {
  const root = new URL('../demo/', import.meta.url); let lists = 0;
  for (const f of fs.readdirSync(root, { recursive: true })) if (/\.(md|ya?ml)$/.test(f)) {
    const text = fs.readFileSync(new URL(f, root), 'utf8'), t = f.endsWith('.md') ? splitFrontMatter(text).frontMatter.replace(/^---\n|---\n$/g, '') : text, { values } = readYaml(t);
    assert.equal(writeYaml(t, values), t, f); assert.equal(writeYaml(t, {}), t, f);
    for (const [k, v] of Object.entries(values)) if (Array.isArray(v) && v.length) { lists++; assert.equal(writeYaml(writeYaml(t, { [k]: [...v, 'zz'] }), { [k]: v }), t, `${f}: ${k}`); }
  }
  assert.ok(lists > 20);
});
