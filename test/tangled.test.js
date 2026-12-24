// Text that would stall or crash a Markdown renderer isn't saved, shown, or built. Ordinary text, however long, is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { options } from '../demo/site/cms/host.js';
import { readEntry } from '../src/content/entries.js';
import { tangled } from '../src/content/tangled.js';
import { buildSite } from '../src/site/build.js';
import { readSite } from '../tools/read-site.js';
import { newBrowser, ORIGIN } from './browser.js';

const KNOTS = { quotes: '>'.repeat(5e4) + 'a', 'quotes, spaced': '> '.repeat(5e4), lists: '- '.repeat(5e4) + 'x', links: '[a]('.repeat(2e4), stars: '*a '.repeat(3e4), 'stars over lines': '*a *a *a\n'.repeat(1e4), 'stars in a quote': '> *a *a *a\n'.repeat(1e4),
  'indented lists': Array.from({ length: 500 }, (_, i) => ' '.repeat(i * 2) + '- a').join('\n'), 'other line endings': '*a *a *a\r\n'.repeat(1e4) };

test('tangled text is found at once, and ordinary text never is', () => {
  for (const s of [' ', '\n', '\t', '\u00a0', ' \n']) { const t = `Then${s.repeat(6000)}this`; assert.match(tangled(t), /more than 5000 spaces or empty lines in a row, after "Then"/); assert.equal(tangled(`Then${s.repeat(2000)}this`), null); }
  assert.match(tangled(`\`\`\`\n${' '.repeat(6000)}\n\`\`\``), /in a row/);
  const at = performance.now(); for (const [k, t] of Object.entries(KNOTS)) assert.ok(tangled(`Fine.\n\n${t}\n`), k);
  const fine = { long: 'A plain sentence, *with* a [link](/a/). '.repeat(40).concat('\n\n').repeat(500), 'a list of links': '- [One](/one/) and *two*\n'.repeat(5000), table: '| a | [b](/b/) |\n'.repeat(2000), notes: '[^n]: A note.\n'.repeat(1000), rules: '---\n\n* * *\n\n' + '-'.repeat(200) + '\n',
    code: '```\n' + '[*_'.repeat(5000) + '\n```\n', quote: '> > A quote in a quote.\n>\n'.repeat(500), 'code with a deep indent': '```\n' + ' '.repeat(200) + '- x\n```\n' };
  for (const [k, t] of Object.entries(fine)) assert.equal(tangled(t), null, k);
  assert.ok(performance.now() - at < 3000);
  for (const e of readSite('demo').entries) assert.equal(tangled(e.entry.body ?? ''), null, e.path);
});

test('it isn\'t saved, and what was there stays', async () => {
  const b = newBrowser(await startDemo({ origin: ORIGIN })); await b.signIn('cleo@example.org'); const p = '/cms/api/entry/articles/night-ferry', e = JSON.parse((await b.get(p)).text);
  for (const [k, t] of Object.entries(KNOTS)) { const r = await b.put(p, { text: `${e.text}\n${t}\n`, sha: e.sha }); assert.ok(r.status >= 400 && r.status < 500, k); assert.match(r.text, /can't be saved yet: its text has/, k); }
  assert.equal(JSON.parse((await b.get(p)).text).sha, e.sha);
});

test('if it arrives another way, the build names the entry instead of hanging', () => {
  const s = readSite('demo'), of = s.site.collection('articles'), at = performance.now();
  const { files, problems } = buildSite({ ...s, entries: [...s.entries, { collection: of, slug: 'odd', path: 'odd', entry: readEntry(of, `---\ntitle: Odd\npublished: 2026-12-22\n---\n${KNOTS.links}`) }], render: options.render, now: Date.UTC(2026, 11, 23), origin: 'https://example.org' });
  assert.match(problems.join(), /^articles\/odd: its text has more than 300 square brackets/); assert.ok(!files.has('/articles/odd/index.html')); assert.ok(performance.now() - at < 5000);
});
