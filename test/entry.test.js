import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fieldsFor, newEntry, slugFrom } from '../src/editor/entry.js';
import { SLUG } from '../src/content/site-file.js';
import { checkDetails } from '../src/editor/details.js';

test('an address made from a title is one the site accepts', () => {
  for (const [title, slug] of [['Reading the tide!', 'reading-the-tide'], ['The Fog Signal’s Répertoire', 'the-fog-signals-repertoire'], ['  --A/B: ../c  ', 'a-b-c'], ['潮汐 1', '潮汐-1'], ['…', '']]) {
    assert.equal(slugFrom(title), slug);
    if (slug) { assert.match(slug, SLUG); assert.equal(slugFrom(slug), slug, 'and stays the same'); }
  }
  assert.ok(slugFrom('word '.repeat(60)).length <= 80);
});

test('a new entry starts with its defaults and its writer as author', () => {
  const me = { person: { entry: 'colin' } }, authors = { name: 'authors', widget: 'relation', multiple: true };
  assert.equal(newEntry({ kind: 'page', fields: [{ name: 'title' }, { name: 'draft', default: true }, authors, { name: 'body', default: 'x' }] }, me), '---\ndraft: true\nauthors: [colin]\n---\n');
  assert.equal(newEntry({ kind: 'data', fields: [{ name: 'name' }] }, me), '');
  assert.ok(!newEntry({ kind: 'page', fields: [authors] }, { person: { entry: null } }).includes('authors'));
});

test('who can read it, and who may edit it, are chosen from the site\'s own groups and people', () => {
  const site = { groups: [{ slug: 'curators', label: 'Curators' }], people: 'people', entries: { people: [{ slug: 'ada', name: 'Ada' }] } };
  const c = { fields: [{ name: 'visibility', label: 'V', required: false }, { name: 'editors', label: 'E', required: false }, { name: 'title' }] };
  const [v, e, t] = fieldsFor(c, site);
  assert.deepEqual(v.options.map(o => o.value), ['public', 'unlisted', 'curators']);
  assert.deepEqual(e.options.map(o => o.value), ['ada', 'curators']);
  assert.equal(v.multiple, false);
  assert.equal(fieldsFor(c, site, { visibility: ['curators', 'studio'] })[0].multiple, true, 'several groups stay several');
  assert.equal(t, c.fields[2]);
  assert.deepEqual(checkDetails([v, e, t], { title: 'T' }), []);
});
