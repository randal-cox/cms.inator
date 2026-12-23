import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyOf, fieldsFor, newEntry, slugFrom } from '../src/editor/entry.js';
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

test('a new entry can start with a date, and a copy is as private as what it came from', () => {
  const me = { person: { entry: 'colin' } }, c = { kind: 'page', fields: [{ name: 'title' }, { name: 'published' }, { name: 'authors', multiple: true }] };
  assert.match(newEntry(c, me, { on: '2027-01-05' }), /published: "?2027-01-05"?\n/); assert.ok(!newEntry(c, me, { on: 'x\nvisibility: public' }).includes('published')); assert.ok(!newEntry({ kind: 'page', fields: [] }, me, { on: '2027-01-05' }).includes('published'));
  const was = '---\ntitle: Fog\npublished: 2026-01-01\nDraft: true\nauthors: [ada, cleo]\neditors: [mia]\nformerly: [mist]\nvisibility: members\ntags: [night]\n# kept\nmood: "grey"\n---\nHello.\n\n{only curators}\nMore.\n{end only}\n';
  assert.equal(copyOf(c, was, me), '---\ntitle: Copy of Fog\nauthors: [colin]\nvisibility: members\ntags: [night]\n# kept\nmood: "grey"\n---\nHello.\n\n{only curators}\nMore.\n{end only}\n');
  for (const bad of ['---\ntitle: Fog\nvisibility: {a: b}\n---\nx\n', '---\ntitle: Fog\n"visibility": members\n---\nx\n']) assert.throws(() => copyOf(c, bad, me), /can't be copied/);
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
