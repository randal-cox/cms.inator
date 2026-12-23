import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalPath, checkGroups, createGroups, parseGroup } from '../src/content/groups.js';

const DEFS = {
  members: { label: 'Members', gate: '/members/' },
  contributors: { label: 'Contributors', gate: '/contributors/', includes: ['members'], may: ['open-drafts'] },
  curators: { label: 'Curators', gate: '/curators/', includes: ['contributors'], may: ['mark-ready'] },
  board: { label: 'Board', gate: '/members/board/' }
};

test('a group gets everything the groups it includes get, all the way down', () => {
  const g = createGroups(DEFS);
  assert.deepEqual(g.expand(['curators']), ['members', 'contributors', 'curators']);
  assert.deepEqual(g.permissions(['curators']), ['open-drafts', 'mark-ready']);
  assert.deepEqual(g.groupsThatMay('open-drafts'), ['contributors', 'curators']);
  assert.deepEqual(g.expand(['a-group-since-deleted']), []);
});

test('changing what a group includes is a change to data only', () => {
  const g = createGroups({ ...DEFS, contributors: { ...DEFS.contributors, includes: ['members', 'board'] } });
  assert.equal(createGroups(DEFS).mayRead('/members/board/', ['contributors']), false);
  assert.equal(g.mayRead('/members/board/', ['contributors']), true);
});

test('gates cover the address itself and everything under it, in any case; a gate inside a gate needs both', () => {
  const g = createGroups(DEFS);
  for (const p of ['/members', '/members/', '/members/a/b.html', '/Members/x']) assert.equal(g.mayRead(p, []), false, p);
  for (const p of ['/', '/membership/', '/about/members/']) assert.equal(g.mayRead(p, []), true, p);
  assert.equal(g.mayRead('/members/board/', ['board']), false);
  assert.equal(g.mayRead('/members/board/', ['board', 'members']), true);
});

test('mistakes in definitions are refused, in words', () => {
  const bad = (defs, re) => { assert.match(checkGroups(defs).join('\n'), re); assert.throws(() => createGroups(defs), re); };
  bad({ a: { label: 'A', includes: ['b'] } }, /includes "b", which isn't a group/);
  bad({ a: { label: 'A', includes: ['b'] }, b: { label: 'B', includes: ['a'] } }, /circle: a → b → a/);
  bad({ a: { label: 'A', gate: 'members' } }, /must look like/);
  bad({ a: { label: 'A', gate: '/x/' }, b: { label: 'B', gate: '/x/' } }, /already has the gate/);
  bad({ a: { label: 'A', may: ['everything'] } }, /isn't a permission/);
  bad({ a: { label: 'A', gates: '/x/' } }, /unknown field "gates"/);
  bad({ a: {} }, /needs a label/);
  bad({ a: { label: 'A', gate: '/account/x/' } }, /can't be a gate/);
  assert.throws(() => parseGroup('a', 'label: A\nincludes:\n  - x: 1\n'), /can't read "includes"/);
  assert.throws(() => parseGroup('a', 'label: A\ngate: /x/\ngate: /y/\n'), /twice/);
});

test('an address with more than one reading has none', () => {
  assert.equal(canonicalPath('/%6dembers/a%20b'), '/members/a b');
  for (const p of ['/members%3F', '/members%23', '/a//members/', '/a/%2e%2e/members/', '/%256dembers/', '/a%5Cb', '/%', '/a%00', 'x']) assert.equal(canonicalPath(p), null, p);
});
