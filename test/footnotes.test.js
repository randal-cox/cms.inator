// Footnotes: on the page, in search, in the checks, and in parts for some readers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findUnfinished } from '../src/content/check.js';
import { readEntry } from '../src/content/entries.js';
import { readNotes, withNotes, wordsOf } from '../src/content/footnotes.js';
import { findLeaks } from '../src/content/leaks.js';
import { buildSite } from '../src/site/build.js';
import { readSite } from '../tools/read-site.js';
import { options } from '../demo/site/cms/host.js';

const s = readSite('demo'), of = s.site.collection('articles');
function made(body) {
  const entries = [...s.entries, { collection: of, slug: 'odd', path: 'odd', entry: readEntry(of, `---\ntitle: Odd one\npublished: 2026-12-22\n---\n${body}`) }], { files, copies, problems } = buildSite({ ...s, entries, render: options.render, now: Date.UTC(2026, 11, 23), origin: 'https://example.org' });
  assert.deepEqual(problems, []);
  assert.deepEqual(findLeaks({ ...s, entries, media: s.site.media, files: [...files].map(([path, text]) => ({ path, text })), others: [...copies.keys()] }), []);
  return { files, page: files.get('/articles/odd/index.html'), full: files.get('/members/articles/odd/index.html') };
}

test('a footnote on the page, and its words in the search', () => {
  const { page, files } = made('One[^a] and 1^st^ and H~2~O.[^b]\n\n[^b]: Second note, see[^c].\n[^a]: First *note*.\n[^c]: Third note.\n[^d]: Loose note.\n');
  assert.match(page, /One<sup id="fnref:a"><a class="footnote-ref" href="#fn:a">1<\/a><\/sup> and 1<sup>st<\/sup> and H<sub>2<\/sub>O/); assert.match(page, /<li id="fn:c">/); assert.ok(!page.includes('Loose'));
  const search = files.get('/search.json'); assert.match(search, /Second note/); assert.match(search, /1st and H2O/); assert.ok(!/Loose note|\[\^/.test(search));
});

test('a private part\'s note stays private, wherever it\'s written, and no two notes have one name', () => {
  const { page, full, files } = made('Open[^x].\n\n{only members}\n\nInner[^x] secret[^s].\n\n[^t]: Told inside.\n\n{end only}\n\nAfter[^t].\n\n[^x]: Shared note.\n[^s]: The keeper never lit the lamp that winter, and wrote it down.\n');
  for (const [p, t] of files) if (!s.groups.gatesFor(p).length) assert.ok(!/never lit|Told inside/.test(t), p);
  assert.match(page, /Shared note/); assert.match(full, /never lit/); assert.match(full, /Told inside/);
  const ids = [...full.matchAll(/ id="([^"]+)"/g)].map(m => m[1]); assert.equal(new Set(ids).size, ids.length, String(ids));
  for (const [, to] of full.matchAll(/href="#(fn[^"]*)"/g)) assert.ok(ids.includes(to), to);
  assert.ok(/<div class="only">[\s\S]*never lit[\s\S]*?<\/div>/.test(full), 'in the box, with the text that uses it');
});

test('what a writer is told about footnotes', () => {
  const find = body => findUnfinished({ collection: { name: 'articles', kind: 'page', fields: [] }, entry: { values: {}, body }, render: options.render, place: () => 'missing' }).join(' ');
  assert.equal(find('One[^a].\n\n[^a]: Yes.\n'), ''); assert.equal(find('Write `[^z]` here.\n\n```\n[^y]\n```\n'), '');
  assert.match(find('One[^a].\n'), /\[\^a\] has no note/); assert.match(find('One.\n\n[^a]: Yes.\n'), /\[\^a\] isn't used/); assert.match(find('One[^a].\n\n[^a]: Yes[^b].\n'), /\[\^b\] has no note/);
  assert.match(find('One[^a].\n\n{only members}\nx\n\n[^a]: Yes.\n{end only}\n'), /others see only \[\^a\]/);
});

test('reading notes: longer ones whole, and notes that name each other', () => {
  assert.deepEqual([...readNotes('A[^1].\n\n[^1]: One[^2].\n\n    More.\n[^2]: Two[^1].\n').used], [['1', 'One[^2].\n\nMore.'], ['2', 'Two[^1].']]);
  assert.equal(withNotes('A[^1].', new Map([['1', 'One.\n\nMore.'], ['2', 'No.']])), 'A[^1].\n\n[^1]: One.\n\n    More.\n'); assert.equal(wordsOf('Plain.'), 'Plain.');
  assert.equal(fs.readFileSync('demo/site/cms/markdown-extras.js', 'utf8'), fs.readFileSync('vendor/draft-inator/editor/markdown-extras.js', 'utf8'), 'the demo\'s copy is draft.inator\'s');
});
