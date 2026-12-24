// Tables with titles, numbers, and captions, and mentions of them, on the site's pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { namesIn, tableProblems, tableWords } from '../src/content/tables.js';
import { readEntry } from '../src/content/entries.js';
import { findUnfinished } from '../src/content/check.js';
import { buildSite } from '../src/site/build.js';
import { readSite } from '../tools/read-site.js';
import { options } from '../demo/site/cms/host.js';

const s = readSite('demo'), of = s.site.collection('articles');
const build = body => buildSite({ ...s, entries: [...s.entries, { collection: of, slug: 'odd', path: 'odd', entry: readEntry(of, `---\ntitle: Odd one\npublished: 2026-12-22\n---\n${body}`) }], render: options.render, now: Date.UTC(2026, 11, 23), origin: 'https://example.org' });
const prose = (body, at = '/articles/odd/') => /<div class="prose">([\s\S]*?)(?:<details class="cite-this"|<section class="sources"|<\/article>)/.exec(build(body).files.get(`${at}index.html`))[1];
const table = (options, cell = '1') => `{table ${options}}\n| A | B |\n| --- | --: |\n| ${cell} | 2 |\n{/table}`;

test('a title and number go above, a caption under, and a mention links to it', () => {
  const page = prose(`See {ref tab:tides}, then {ref fig:mask}.\n\n${table('title:"First"')}\n\n${table('label:tab:tides | title:"High *water*" | caption:"In metres {cite pell-1990 | cue:"Pell 1990"}." | style:compact')}\n\n{figure /uploads/x.jpg | alt:"x" | label:fig:mask}`);
  assert.match(page, /<a class="ref-to" href="#tab-tides">Table 2<\/a>, then <a class="ref-to" href="#fig-mask">Figure 1<\/a>/);
  assert.match(page, /<figure class="table"><figcaption><strong>Table 1\.<\/strong> First<\/figcaption>\s*<div class="scroll" [^>]*><table>/);
  assert.match(page, /<figure class="table style-compact" id="tab-tides"><figcaption><strong>Table 2\.<\/strong> High <em>water<\/em><\/figcaption>[\s\S]*?<\/table><\/div>\s*<p class="under">In metres \(<a class="cite"/);
  assert.match(page, /id="fig-mask">[\s\S]*<strong>Figure 1\.<\/strong>/); assert.doesNotMatch(page, /\{table|\{\/table|\{ref/);
});

test('one with only a caption has no number, and a bare table is as it was', () => {
  const page = prose(`${table('caption:"Just so."')}\n\n| C | D |\n| - | - |\n| 3 | 4 |\n\n${table('title:"Numbered"')}`);
  assert.match(page, /<figure class="table">\s*<div class="scroll" [^>]*><table>/); assert.match(page, /Table 1\.<\/strong> Numbered/); assert.equal((page.match(/<figure/g) ?? []).length, 2); assert.equal((page.match(/<table>/g) ?? []).length, 3);
});

test('nothing in a table\'s own lines gets out as HTML', () => {
  const page = prose(table('label:tab:x | title:"<img src=x onerror=alert(1)>" | caption:"[a](javascript:alert(1)) <script>" | style:x"onload="y', '<b>bold</b>'));
  assert.doesNotMatch(page, /<img src=x|<script|javascript:|onload="|<b>/); assert.equal((page.match(/<figure/g) ?? []).length, (page.match(/<\/figure>/g) ?? []).length);
});

test('in code, and with an end missing, the lines stay as written', () => {
  assert.match(prose('```\n' + table('title:"T"') + '\n```'), /<code>\{table title/); assert.match(prose('Use `{ref tab:x}` here.'), /<code>\{ref tab:x\}/);
  assert.match(prose('{table title:"T"}\n\nNo table.'), /\{table title/); assert.match(prose('See {ref tab:gone}.'), /See \{ref tab:gone\}/);
});

test('each reader\'s numbers come from what they can read, so a gap never tells of a hidden table', () => {
  const body = `{only members}\n${table('title:"Hidden one"')}\n{end only}\n\n${table('label:tab:open | title:"Open one"')}\n\nSee {ref tab:open}.`;
  const everyone = prose(body), members = prose(body, '/members/articles/odd/');
  assert.match(everyone, /Table 1\.<\/strong> Open one/); assert.match(everyone, />Table 1<\/a>/); assert.doesNotMatch(everyone, /Hidden|Table 2/);
  assert.match(members, /Table 1\.<\/strong> Hidden one[\s\S]*Table 2\.<\/strong> Open one[\s\S]*>Table 2<\/a>/);
});

test('search and summaries have a table\'s words, and none of its marks', () => {
  const { files } = build(`See {ref tab:t}.\n\n${table('label:tab:t | title:"Spring tides"', 'Neap')}`), found = JSON.stringify(JSON.parse(files.get('/search.json')));
  assert.match(found, /See Table 1\. Spring tides A B Neap 2/); assert.doesNotMatch(files.get('/feed.xml'), /\{table|\{ref|\| ---/);
  assert.equal(tableWords('No table | here.'), 'No table | here.');
});

test('words put in to be replaced are pointed out', () => {
  const find = body => findUnfinished({ collection: of, entry: readEntry(of, `---\ntitle: T\n---\n${body}`), render: options.render }).join();
  assert.match(find('{only members}\n\nWhat Members read here.\n\n{end only}\n\nHello.'), /"What Members read here\." is still in the text/); assert.doesNotMatch(find('Do ask What Members read here. And more.'), /still in/);
});

test('the check before publishing tells the writer what\'s wrong', () => {
  assert.deepEqual(tableProblems(`${table('label:tab:a | title:"T"')}\n\n{ref tab:a}\n\n\`{ref tab:no}\``), []);
  assert.match(tableProblems('{table title:"T"}\nwords')[0], /isn't around a whole table/); assert.match(tableProblems(`${table('label:tab:a')}\n\n${table('label:tab:a')}`)[0], /used twice/);
  const found = findUnfinished({ collection: of, entry: readEntry(of, `---\ntitle: T\n---\n{only members}\n${table('label:tab:in | title:"T"')}\n{end only}\n\nSee {ref tab:in}.`), render: options.render });
  assert.equal(found.filter(m => /tab:in/.test(m)).length, 1); assert.deepEqual([...namesIn([table('label:tab:in')])], [['tab:in', 'Table 1']]);
});
