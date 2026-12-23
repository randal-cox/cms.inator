import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYaml } from '../src/content/yaml-tree.js';

test('reads what configuration files use', () => {
  assert.deepEqual(parseYaml(`# a comment
backend:
  name: github
  repo: org/site   # where
collections:
  - name: essays
    label: "Essays: all"
    create: true
    fields:
      - { name: title, label: Title, hint: 'It''s short', pattern: ['^\\S', "Can't start, with a space"] }
      - {label: "URL", name: url, default: https://example.org/a, options: [{ label: One, value: 1 }, two, null]}
  -
    name: people
    fields: [
      { name: name },
      { name: bio, widget: text }
    ]
items:
- a
- - b
  - c
empty:
text: |
  one
    two

  three
folded: >-
  one
  two

  three
"quoted key": 1
last: {}
`), {
    backend: { name: 'github', repo: 'org/site' },
    collections: [
      { name: 'essays', label: 'Essays: all', create: true, fields: [
        { name: 'title', label: 'Title', hint: "It's short", pattern: ['^\\S', "Can't start, with a space"] },
        { label: 'URL', name: 'url', default: 'https://example.org/a', options: [{ label: 'One', value: 1 }, 'two', null] }] },
      { name: 'people', fields: [{ name: 'name' }, { name: 'bio', widget: 'text' }] }],
    items: ['a', ['b', 'c']], empty: null, text: 'one\n  two\n\nthree\n', folded: 'one two\nthree', 'quoted key': 1, last: {}
  });
  assert.equal(parseYaml('# nothing\n'), null);
});

test('refuses what it can\'t read, naming the line', () => {
  const bad = (text, re) => assert.throws(() => parseYaml(text), re, text);
  bad('a: 1\na: 2\n', /Line 2: "a" is given twice/);
  bad('a: {b: 1, b: 2}', /twice/);
  bad('a: &x 1\n', /Line 1: can't read &x/);
  bad('a: *x\n', /can't read/);
  bad('a: one\n  two\n', /Line 2: .*run on/);
  bad('a:\n    b: 1\n  c: 2\n', /Line 3/);
  bad('a: [1, 2\nb: 3\n', /isn't closed/);
  bad('a:\n\tb: 1\n', /tab/);
  bad('just words\nmore: 1\n', /Line 1/);
  bad('__proto__: 1', /can't be used/);
});
