// What every page needs for a keyboard and a screen reader, as far as its HTML can tell. How it looks, and what the
// editor draws for itself, is checked in a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

/** What's wrong with a page, in words. */
function faults(html) {
  const out = [], all = re => [...html.matchAll(re)], ids = all(/<[^>]*\sid="([^"]*)"/g).map(m => m[1]), text = s => s.replace(/<[^>]*>/g, '').trim(), attr = (tag, k) => new RegExp(`\\s${k}="([^"]*)"`).exec(tag)?.[1];
  if (!/<html lang="en"/.test(html) || !/<title>[^<]+<\/title>/.test(html)) out.push('no language or title');
  if (all(/<main[\s>]/g).length !== 1) out.push('not one main part');
  const levels = all(/<h([1-6])[\s>]/g).map(m => Number(m[1])); if (levels.filter(n => n === 1).length !== 1) out.push('not one main heading'); levels.reduce((was, n) => { if (n > was + 1) out.push(`a heading of level ${n} after ${was}`); return n; }, 0);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) out.push(`two things called ${id}`);
  for (const [, k, v] of all(/\s(for|aria-labelledby|aria-describedby|aria-controls)="([^"]*)"/g)) for (const id of v.split(' ')) if (!ids.includes(id)) out.push(`${k} names ${id}, which isn't there`);
  for (const [tag] of all(/<img\s[^>]*>/g)) if (attr(tag, 'alt') === undefined) out.push(`no alt: ${tag}`);
  for (const [tag, , attrs, inner] of all(/<(a|button|summary)(\s[^>]*)?>([\s\S]*?)<\/\1>/g)) if (!/aria-hidden="true"/.test(attrs ?? '') && !text(inner) && !attr(attrs ?? '', 'aria-label') && !/<img[^>]*alt="[^"]+"/.test(inner)) out.push(`nothing to call ${tag.slice(0, 80)}`);
  const wrapped = all(/<label[\s>][\s\S]*?<\/label>/g).map(m => m[0]).join(''), named = all(/<label[^>]*\sfor="([^"]*)"/g).map(m => m[1]);
  for (const [tag] of all(/<(?:input|select|textarea)(?:\s[^>]*)?>/g)) if (!/type="hidden"/.test(tag) && !attr(tag, 'aria-label') && !attr(tag, 'aria-labelledby') && !named.includes(attr(tag, 'id')) && !wrapped.includes(tag)) out.push(`no label: ${tag}`);
  for (const [t] of all(/<table[\s\S]*?<\/table>/g)) if (!/<th scope="col"/.test(t)) out.push('a table with no headings');
  if (all(/<table[\s>]/g).length !== all(/class="scroll" tabindex="0" role="region" aria-label="[^"]+"><table/g).length) out.push('a table that can\'t be scrolled from the keyboard');
  if (/<nav[\s>]/.test(html)) { const to = /<a class="skip" href="#([^"]+)"/.exec(html)?.[1]; if (!to || !ids.includes(to)) out.push('no way past the menu'); }
  return out;
}

test('every page has its headings, names, and labels in order', async () => {
  const site = await startDemo({ origin: ORIGIN, drafts: true }), out = newBrowser(site), ada = newBrowser(site), colin = newBrowser(site); await ada.signIn('ada@example.org'); await colin.signIn('colin@example.org');
  const id = (await colin.whoami()).person.id, bad = [];
  const pages = [[out, ['/', '/articles/', '/articles/reading-the-tide/', '/tags/', '/tags/tides/', '/people/', '/people/colin/', '/sources/', '/search/', '/about/', '/nowhere/', '/account/sign-in', '/account/code', '/you/reading/', '/you/appearance/']],
    [colin, ['/members/', '/you/', '/you/roles/', '/you/contributing/', '/you/emails/', '/you/access/', '/account/close', '/cms/', '/cms/content/articles', '/account/people']],
    [ada, ['/cms/', ...['articles', 'tags', 'people', 'pages'].map(c => '/cms/content/' + c), '/cms/all', '/cms/all?q=tide&problem=any', '/cms/media', '/cms/to-fix', '/cms/review', '/cms/quick/articles/night-ferry', '/cms/roles', '/cms/activity', '/account/people', '/account/people/' + id, '/cms/rename/articles/night-ferry', '/cms/preview/articles/the-names-of-mud', '/you/emails/']]];
  for (const [b, list] of pages) for (const p of list) { const r = await b.get(p); assert.match(r.headers.get('content-type') ?? '', /text\/html/, p); bad.push(...faults(r.text).map(f => `${p}: ${f}`)); }
  assert.deepEqual(bad, []);
});

test('the check itself notices each fault', () => {
  const good = '<!doctype html><html lang="en"><title>T</title><main id="m"><h1>A</h1></main>'; assert.deepEqual(faults(good), []);
  for (const [html, n] of [['<h3>B</h3>', 1], ['<h1>B</h1>', 1], ['<i id="m"></i>', 1], ['<a href="/"></a>', 1], ['<input name="x">', 1], ['<img src="x">', 1], ['<b aria-describedby="gone"></b>', 1], ['<nav>x</nav>', 1], ['<table><tr><td>1</table></table>', 2], ['<label>N <input name="x"></label>', 0]]) assert.equal(faults(good + html).length, n, html);
});

test('after a form, the keyboard starts at the result, or at what went wrong', async () => {
  const site = await startDemo({ origin: ORIGIN }), out = newBrowser(site), ada = newBrowser(site); await ada.signIn('ada@example.org');
  assert.match((await out.post('/account/code', { code: '1' })).text, /role="alert" tabindex="-1" autofocus/);
  const r = await ada.post('/cms/content/articles', { action: '' }); assert.equal(r.status, 400); assert.match(r.text, /role="alert" tabindex="-1" autofocus/); assert.match(r.text, /<select name="action" required>/);
});
