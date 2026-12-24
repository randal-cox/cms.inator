// What the leak check finds in a built site: words out of sight in the source, and words written another way on the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, leaks, page } from './small-site.js';

const S = 'content/articles/s.md', WORDS = 'Nine grey seals asleep beneath the old slipway before breakfast one morning', secret = page('title: Seals\nvisibility: members', `${WORDS}.`);
const found = (files, text, path = '/a/index.html') => leaks(files, path, text).some(x => /contains text from/.test(x));

test('the words of captions, alt text, credits, and titles are looked for, in a private part too', () => {
  const table = o => `{table ${o}}\n| a | b |\n|---|---|\n| 1 | 2 |\n{/table}`;
  for (const said of [...['caption', 'alt', 'credit'].map(k => `{figure https://p.example/a.jpg | ${k}:"${WORDS}"}`), table(`title:"${WORDS}"`), table(`caption:"${WORDS}"`), `![x](https://p.example/a.jpg "${WORDS}")`, `![${WORDS}](https://p.example/a.jpg)`, `[x](https://p.example/ "${WORDS}")`]) {
    assert.ok(found({ [S]: page('title: Seals\nvisibility: members', `Hello.\n\n${said}`) }, `<p>${WORDS}</p>`), said);
    assert.ok(found({ [S]: page('title: Seals', `Hello.\n\n{only members}\n${said}\n{end only}`) }, `<p>${WORDS}</p>`), `in a part: ${said}`);
  }
});

test('only something on the site now can have made the same words public', () => {
  const also = fields => found({ [S]: secret, 'content/articles/d.md': page(`title: D\n${fields}`, `${WORDS}.`) }, `<p>${WORDS}</p>`);
  assert.equal(also('published: 2026-12-01'), false);
  for (const off of ['draft: true', 'published: 2099-01-01', 'trashed: 2026-12-01', 'published: 15 January']) assert.equal(also(off), true, off);
});

test('words are found when they\'re encoded, escaped, broken up, or in a field that can\'t be read', () => {
  const html = `<p>${WORDS.replace('grey seals', '<em>grey seals</em>').replace('slipway', '<strong>slip</strong>way')}</p>`;
  assert.ok(found({ [S]: secret }, `<a href="https://social.example/share?text=${encodeURIComponent(WORDS)}">Share</a>`), 'in an address');
  assert.ok(found({ [S]: secret }, `<content type="html">${html.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</content>`, '/feed.xml'), 'in a feed');
  assert.ok(found({ [S]: secret }, JSON.stringify({ html }), '/s.json'), 'in a data file');
  assert.ok(found({ [S]: page('title: Seals\nvisibility: members', 'Nine grey seals asleep {cite marsh-1987-tides} beneath the old slipway today.') }, '<p>Nine grey seals asleep (<a href="#x">Marsh 1987</a>) beneath the old slipway today.</p>'), 'around a citation');
  assert.ok(found({ [S]: page(`title: Seals\nvisibility: members\nnotes:\n  - text: ${WORDS}`) }, `<p>${WORDS}</p>`), 'a list with fields of its own');
});

test('addresses are found percent-encoded, and after a comma in srcset', () => {
  const kept = { 'content/articles/ключ.md': page('title: Key\nvisibility: unlisted') };
  for (const at of ['/articles/ключ/', encodeURI('/articles/ключ/')]) assert.match(String(leaks(kept, '/sitemap.xml', `<loc>https://example.org${at}</loc>`)), /unlisted/, at);
  assert.match(String(leaks({ [S]: secret }, '/a/index.html', '<img srcset="/a.jpg 1x,/members/uploads/p.jpg 2x">')), /points to a gated page/);
});

test('what the build puts where it should be is no leak', () => {
  const only = (who, text) => `{only ${who}}\n${text}\n{end only}`;
  // Editors may read what's for members too, so the first gate to open for a part isn't always the part's own.
  assert.deepEqual(build({ 'content/articles/x.md': page('title: X\npublished: 2026-12-01', `Hi.\n\n${only('curators', 'For editors this is a sentence of quite enough words.')}\n\n${only('members', `${WORDS}.`)}`) }).leaks(), []);
  assert.deepEqual(build({ 'content/tags/t.md': page('title: T\nvisibility: unlisted'), 'content/articles/x.md': page('title: X\npublished: 2026-12-01\ntags: [t]') }).leaks(), []);
});
