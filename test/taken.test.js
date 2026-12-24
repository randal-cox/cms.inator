// Addresses the site uses itself can't be given to an entry, however they're written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/start.js';
import { newBrowser, ORIGIN } from './browser.js';

test('a page can\'t take an address the site uses itself, in any capitals', async () => {
  const site = await startDemo({ origin: ORIGIN }), ada = newBrowser(site); await ada.signIn('ada@example.org');
  const put = slug => ada.put(`/cms/api/entry/pages/${encodeURIComponent(slug)}`, { text: '---\ntitle: Mine\n---\nx\n', sha: null });
  for (const slug of ['members', 'tags', 'cms', 'api', 'uploads', 'you']) for (const s of [slug, slug[0].toUpperCase() + slug.slice(1)]) { const r = await put(s); assert.ok(r.status >= 400 && r.status < 500, `${s}: ${r.status}`); assert.match(r.text, /site uses itself|address|such entry/i, s); }
  assert.equal((await put('About')).status, 400, 'no capitals in a new one'); site.hub.push({ 'content/pages/Visit-Us.md': '---\ntitle: V\n---\n\nx\n' }); assert.equal((await put('visit-us')).status, 409, 'there is one in capitals already'); assert.equal((await put('contact-us')).status, 200);
});
