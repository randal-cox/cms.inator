// Page, column, and section breaks: nothing on a screen, and what the writer asked for on paper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRINT_BREAKS, withBreaks } from '../src/content/breaks.js';
import { readEntry } from '../src/content/entries.js';
import { buildSite } from '../src/site/build.js';
import { readSite } from '../tools/read-site.js';
import { options } from '../demo/site/cms/host.js';
import fs from 'node:fs';

const s = readSite('demo'), of = s.site.collection('articles');
const build = (body, visibility = '') => buildSite({ ...s, entries: [...s.entries, { collection: of, slug: 'odd', path: 'odd', entry: readEntry(of, `---\ntitle: Odd one\npublished: 2026-12-22\n${visibility}---\n${body}`) }], render: options.render, now: Date.UTC(2026, 11, 23), origin: 'https://example.org' });
const prose = body => /<div class="prose">([\s\S]*?)(?:<details class="cite-this"|<section class="sources"|<\/article>)/.exec(build(body).files.get('/articles/odd/index.html'))[1];

test('each break is an empty box for the printer, and no words', () => {
  const page = prose('One.\n\n{break page}\n\nTwo.\n{break column}\nThree.\n\n{break section | start:odd}\n\nFour.');
  assert.match(page, /One\.<\/p>\s*<div class="break break-page" aria-hidden="true"><\/div>\s*<p>Two\.<\/p>\s*<div class="break break-column"[^>]*><\/div>\s*<p>Three\.<\/p>\s*<div class="break break-odd"/);
  assert.doesNotMatch(page, /\{break|figure\d/); const { files } = build('One.\n\n{break page}\n\nTwo.');
  for (const f of ['/search.json', '/feed.xml', '/index.html']) assert.doesNotMatch(files.get(f), /\{break/, f);
});

test('columns close again, whatever comes after', () => {
  for (const [md, opened] of [['{break section | columns:2}\n\nA\n\n{break section}\n\nB', 1], ['{break section | columns:3}\n\n- A\n- B', 1], ['{break section | columns:2}\nA\n{break section | columns:2}\nB', 2], ['{break section | columns:2}\n\nA {cite pell-1931-clock}.\n\n{figure /uploads/a-day-of-tide-1600x1000-730eddabba09c3c4.png | alt:"x"}', 1]]) {
    const page = prose(md); assert.equal((page.match(/<div class="columns /g) ?? []).length, opened, md);
    const out = withBreaks(md, x => x); assert.equal((out.match(/<div/g) ?? []).length, (out.match(/<\/div>/g) ?? []).length, md);
  }
});

test('in code, a quotation, or a sentence it\'s only text; a kind nobody knows is left out', () => {
  assert.match(prose('```\n{break page}\n```'), /<code>\{break page\}/); assert.match(prose('Type {break page} here.'), /Type \{break page\} here/); assert.match(prose('> {break page}'), /<blockquote>[\s\S]*\{break page\}/);
  assert.doesNotMatch(prose('A\n\n{break "><script>alert(1)</script>}'), /<script/); assert.doesNotMatch(prose('A\n\n{break chapter}\n\nB'), /break/);
});

test('a break in a part for some readers stays in that part', () => {
  const { files, problems } = build('Open.\n\n{only members}\nPrivate.\n\n{break section | columns:2}\n\nMore.\n{end only}\n\nAfter.'); assert.deepEqual(problems, []);
  assert.doesNotMatch(files.get('/articles/odd/index.html'), /class="(break|columns)/);
  assert.match(files.get('/members/articles/odd/index.html'), /<div class="only">[\s\S]*columns-2[\s\S]*More\.<\/p>\s*<\/div>\s*<\/div>[\s\S]*After/);
});

test('the site\'s stylesheet has the same rules for paper as an exported copy', () => {
  const css = fs.readFileSync('src/site/public/theme.css', 'utf8'); for (const l of PRINT_BREAKS.split('\n')) assert.ok(css.includes(l.trim()), l);
});
