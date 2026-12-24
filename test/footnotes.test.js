// Footnotes: on the page, in search, in the checks, and in parts for some readers only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { findUnfinished } from '../src/content/check.js';
import { readEntry } from '../src/content/entries.js';
import { prose, readNotes, usesIn, withNotes, wordsOf } from '../src/content/footnotes.js';
import { findLeaks } from '../src/content/leaks.js';
import { buildSite } from '../src/site/build.js';
import { readSite } from '../tools/read-site.js';
import { codeRanges } from '../vendor/draft-inator/editor/code.js';
import { options } from '../demo/site/cms/host.js';

const s = readSite('demo'), of = s.site.collection('articles');
function built(body) {
  const entries = [...s.entries, { collection: of, slug: 'odd', path: 'odd', entry: readEntry(of, `---\ntitle: Odd one\npublished: 2026-12-22\n---\n${body}`) }], { files, copies, problems } = buildSite({ ...s, entries, render: options.render, now: Date.UTC(2026, 11, 23), origin: 'https://example.org' });
  const leaks = (extra = []) => findLeaks({ ...s, entries, media: s.site.media, files: [...[...files].map(([path, text]) => ({ path, text })), ...extra], others: [...copies.keys()] });
  return { files, problems, leaks, page: files.get('/articles/odd/index.html'), full: files.get('/members/articles/odd/index.html') };
}

function made(body) { const m = built(body); assert.deepEqual(m.problems, []); assert.deepEqual(m.leaks(), []); return m; }

test('a footnote on the page, and its words in the search', () => {
  const { page, files } = made('One[^a] and 1^st^ and H~2~O.[^b]\n\n[^b]: Second note, see[^c].\n[^a]: First *note*.\n[^c]: Third note.\n[^d]: Loose note.\n');
  assert.match(page, /One<sup id="fnref:a"><a class="footnote-ref" href="#fn:a">1<\/a><\/sup> and 1<sup>st<\/sup> and H<sub>2<\/sub>O/); assert.match(page, /<li id="fn:c">/); assert.ok(!page.includes('Loose'));
  const search = files.get('/search.json'); assert.match(search, /Second note/); assert.match(search, /1st and H2O/); assert.ok(!/Loose note|\[\^/.test(search));
});

test('a private part\'s own note stays private, and no two notes have one name', () => {
  const { page, full, files } = made('Open[^x].\n\n{only members}\n\nInner[^x] secret[^s].\n\n[^x]: Its own note.\n[^s]: The keeper never lit the lamp that winter, and wrote it down.\n[^t]: Told inside[^s].\n\n{end only}\n\nAfter[^t].\n\n[^x]: Shared note.\n');
  for (const [p, t] of files) if (!s.groups.gatesFor(p).length) assert.ok(!/never lit|Told inside|Its own note/.test(t), p);
  assert.match(page, /Shared note/); assert.match(full, /never lit/); assert.match(full, /Shared note/); assert.match(full, /Its own note/); assert.ok(!full.includes('Told inside'), 'a note is for the part it\'s in');
  const ids = [...full.matchAll(/ id="([^"]+)"/g)].map(m => m[1]); assert.equal(new Set(ids).size, ids.length, String(ids));
  for (const [, to] of full.matchAll(/href="#(fn[^"]*)"/g)) assert.ok(ids.includes(to), to);
  assert.ok(/<div class="only">[\s\S]*never lit[\s\S]*?<\/div>/.test(full), 'in the box, with the text that uses it');
});

test('a private part whose note is outside it isn\'t published at all, however the note is written', () => {
  const text = note => `Public words here.\n\n{only members}\nInner text[^s].\n{end only}\n\nAfter words.\n\n${note}\n`, note = 'SECRET the keeper never lit the lamp that winter at all.';
  const ways = { plain: text(`[^s]: ${note}`), 'other line endings': text(`[^s]: ${note}`).replaceAll('\n', '\r\n'), 'a character that breaks lines': text(`[^s]: The\u2028${note}`), 'a line not indented': text(`[^s]: Long\n${note}`),
    'a line that looks like a fence': text('```tide``` is a word.\n\n[^s]: ' + note), 'in a list': text(`- [^s]: ${note}`), 'in a quote': text(`> [^s]: ${note}`), 'a space in its name': text(`[^s t]: ${note}`).replace('[^s].', '[^s t].'), 'a picture after it': text('[^s]: The chart.\n{figure /uploads/secret.jpg | alt:"SECRET alt"}'),
    'used in a way that isn\'t one': text(`Not \\[^s] one.\n\n[^s]: ${note}`), 'a hidden character': text(`[^s\u200b]: ${note}`), 'a space before the colon': text(`[^s] : ${note}`), 'capitals': text(`[^S]: ${note}`), 'a bracket in its name': text(`[^a[b]: ${note}`).replace('[^s].', '[^a[b].'),
    'in a part for others': text(`{only studio}\n[^s]: ${note}\n{end only}`), 'in place of a private part': text(`{only studio}\nx\n{otherwise}\n[^s]: ${note}\n{end only}`) };
  for (const [way, body] of Object.entries(ways)) {
    const { files, problems, leaks } = built(body); assert.match(problems.join(), /its note is outside that part/, way);
    for (const [p, t] of files) assert.ok(!/SECRET|secret\.jpg/.test(t), `${way}: ${p}`);
    if (way !== 'a picture after it') assert.match(leaks([{ path: '/x.html', text: `<p>${note}</p>` }]).join(), /x\.html/, way);
  }
});

test('the leak check reads past footnote markers and small letters', () => {
  const planted = (inner, html) => built(`Open.\n\n{only members}\n${inner}\n{end only}\n`).leaks([{ path: '/x.html', text: `<p>${html}</p>` }]).join();
  assert.match(planted('Keep the brass key[^k] under stone.\n\n[^k]: Which key.', 'Keep the brass key under stone.'), /x\.html/);
  assert.match(planted('The mix H~2~O and CO~2~ with NH~3~ over SO~4~ then O~2~ again.', 'The mix H<sub>2</sub>O and CO<sub>2</sub> with NH<sub>3</sub> over SO<sub>4</sub> then O<sub>2</sub> again.'), /x\.html/);
});

test('a long text of nothing but backticks or brackets is read quickly', () => {
  const at = performance.now(); for (const t of ['`'.repeat(4e5) + 'a', '[^'.repeat(2e5), '` `` '.repeat(1e5), '[^a'.repeat(2e5), '{only members}\n' + '[^'.repeat(2e5) + '\n{end only}\n']) { wordsOf(t); findUnfinished({ collection: { name: 'articles', kind: 'page', fields: [] }, entry: { values: {}, body: t } }); }
  assert.ok(performance.now() - at < 3000, `${performance.now() - at} ms`);
});

test('what a writer is told about footnotes', () => {
  const find = body => findUnfinished({ collection: { name: 'articles', kind: 'page', fields: [] }, entry: { values: {}, body }, render: options.render, place: () => 'missing' }).join(' ');
  assert.equal(find('One[^a].\n\n[^a]: Yes.\n'), ''); assert.equal(find('Write `[^z]` here.\n\n```\n[^y]\n```\n'), '');
  assert.match(find('One[^a].\n'), /\[\^a\] has no note/); assert.match(find('One.\n\n[^a]: Yes.\n'), /\[\^a\] isn't used/); assert.match(find('One[^a].\n\n[^a]: Yes[^b].\n'), /\[\^b\] has no note/);
  assert.match(find('One[^a].\n\n{only members}\nx\n\n[^a]: Yes.\n{end only}\n'), /others see only \[\^a\]/);
  assert.match(find('One[^a].\n\n[^a]: Long\nline.\n'), /goes on to another line/); assert.equal(find('One[^a][^b].\n\n[^a]: Yes.\n[^b]: Long\n    line.\n\nMore.\n'), '');
  assert.match(find('One[^a b].\n\n[^a b]: Yes.\n'), /isn't read as one/); assert.match(find('One[^a].\n\n- [^a]: Yes.\n'), /isn't read as one/);
  assert.match(find('One[^é][^ü].\n\n[^é]: Yes.\n[^ü]: No.\n'), /mixed up/); assert.match(find('One.\n\n{figure /a.jpg | alt:"A" | caption:"See[^a]"}\n'), /in its caption/);
});

test('reading notes: longer ones whole, and notes that name each other', () => {
  assert.deepEqual([...readNotes('A[^1].\n\n[^1]: One[^2].\n\n    More.\n[^2]: Two[^1].\n').used], [['1', 'One[^2].\n\nMore.'], ['2', 'Two[^1].']]);
  assert.equal(withNotes('A[^1].', new Map([['1', 'One.\n\nMore.'], ['2', 'No.']])), 'A[^1].\n\n[^1]: One.\n\n    More.\n'); assert.equal(wordsOf('Plain.'), 'Plain.');
  for (const f of ['markdown-extras.js', 'code.js']) assert.equal(fs.readFileSync(`demo/site/cms/${f}`, 'utf8'), fs.readFileSync(`vendor/draft-inator/editor/${f}`, 'utf8'), `the demo's ${f} is draft.inator's`);
});

test('code is found by the editor\'s own rules, and quickly', () => {
  const like = text => { let out = '', at = 0; for (const [a, z] of codeRanges(text)) { out += text.slice(at, a) + ' '; at = z; } return out + text.slice(at); };
  const bits = ['```', '~~~', '`', '``', '````', ' ', '\n', '\n\n', '[^1]', 'a', '> ', '- ', '    ', '\\']; let seed = 7; const pick = n => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 20000; i++) { const text = Array.from({ length: 1 + pick(10) }, () => bits[pick(bits.length)]).join(''); assert.equal(prose(text), like(text), JSON.stringify(text)); }
  assert.deepEqual(usesIn('```not a block``` and [^1]\n\n[^2]'), ['1', '2']); assert.deepEqual(usesIn('> ```\n> [^1]\n\n[^2]'), ['2']); assert.deepEqual(usesIn('\\`[^1]`'), ['1']);
  const at = performance.now(); prose('\\``a'.repeat(50000)); assert.ok(performance.now() - at < 400);
});
