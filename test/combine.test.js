// Two people's changes to one entry: put together when they're apart, and never when there's any doubt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combine } from '../src/content/combine.js';
import { textFor, zonesOf } from '../src/content/passages.js';

const A = 'The harbour opens at six every morning.', P = 'The pilot kept a list of every wreck.', G = 'Members meet on the quay each Friday.', Z = 'Nobody has mended the north light.', N = 'A new paragraph about the ferry timetable.', S = 'His daughter told us the secret part.';
const j = (...p) => p.join('\n\n') + '\n', front = (f, body = j(A, P, Z)) => `---\n${f}---\n${body}`, both = (b, m, t) => combine(b, m, t).text;

test('changes in different paragraphs, and to different fields, go together', () => {
  const b = front('title: Fog\ntags: [sea]\n# kept\nmood: "grey"\n'), m = front('title: Fog, again\ntags: [sea]\n# kept\nmood: "grey"\n', j(A + ' Mine.', P, Z)), t = front('title: Fog\ntags: [sea, night]\n# kept\nmood: "grey"\nexcerpt: Short.\n', j(A, P + ' Theirs.', Z, N)), r = combine(b, m, t);
  assert.equal(r.text, front('title: Fog, again\ntags: [sea, night]\n# kept\nmood: "grey"\nexcerpt: Short.\n', j(A + ' Mine.', P + ' Theirs.', Z, N)));
  assert.deepEqual(r.theirs, { fields: ['tags', 'excerpt'], places: 2 });
  assert.equal(both(b, b, t), t); assert.equal(both(b, m, b), m); assert.equal(both(b, m, m), m);
  assert.equal(both(b.replace(/\n/g, '\r\n'), m, t.replace(/\n/g, '\r\n')), r.text.replace(/\n/g, '\r\n'), 'line endings stay theirs');
  assert.equal(combine('name: A\nnote: x\n', 'name: B\nnote: x\n', 'name: A\nnote: y\n', { data: true }).text, 'name: B\nnote: y\n');
});

test('the same paragraph, place, or field clashes, and it says which', () => {
  const b = front('title: Fog\n');
  for (const [m, t, why] of [[j(A + ' 1', P, Z), j(A + ' 2', P, Z), 'one paragraph'], [j(A, N, P, Z), j(A, S, P, Z), 'one place'], [j(A, Z), j(A, P + ' 2', Z), 'gone and changed'], [j(A, N, P, Z), j(A, P + ' 2', Z), 'right beside'], [j(P, A, Z), j(A, Z, P), 'moved to two places']]) {
    const r = combine(b, front('title: Fog\n', m), front('title: Fog\n', t)); assert.equal(r.text, null, why); assert.deepEqual(r.clash, { fields: [], text: true, unsure: false }, why);
  }
  assert.deepEqual(combine(b, front('title: X\n'), front('title: Y\n')).clash, { fields: ['title'], text: false, unsure: false });
  assert.equal(both(b, front('title: X\n'), front('title: X\n')), front('title: X\n'));
});

test('who can read it is never combined', () => {
  const open = front('title: Fog\n'), shut = front('title: Fog\nvisibility: [members]\n'), mine = front('title: Fog\nvisibility: [members]\n', j(A, P, Z, S));
  assert.deepEqual(combine(shut, mine, open).clash.fields, ['visibility'], 'they opened it while I wrote something private');
  assert.deepEqual(combine(open, shut, front('title: Fog\n', j(A, P, Z, N))).clash.fields, ['visibility']);
  // Parts for some readers: marker lines moved, added, taken away, or broken.
  const O = '{only members}', E = '{end only}', b = j(A, O, G, E, P, Z), add = j(A, O, G, S, E, P, Z);
  for (const t of [j(A, G, P, Z), j(A, O, G, P, E, Z), j(A, '{only studio}', G, E, P, Z), j(A, O, G, P, Z), j(A, O, G, E, O, P, E, Z)]) assert.equal(both(b, add, t), null, t);
  // They moved a private paragraph out. What I put beside it stays in.
  const r = both(b, j(A, O, G, S, E, P, Z), j(A, O, G, E, P + ' Theirs.', Z)); assert.equal(r, j(A, O, G, S, E, P + ' Theirs.', Z)); assert.doesNotMatch(textFor(r, () => false), /secret/);
});

test('footnotes, code, and fields it can\'t read', () => {
  const b = j(A, P, Z), n = (x, y) => j(A + (x ? '[^1]' : ''), P, Z + (y ? '[^1]' : ''));
  assert.equal(both(b, n(1, 0) + '\n[^1]: Mine, about it.\n', j('[^1]: Theirs, about it.', A, P, Z + '[^1]')), null, 'two notes with one name');
  const code = '```\none\n\ntwo\n```'; assert.equal(both(j(A, code, Z), j(A + ' M', code, Z), j(A, code.replace('two', 'three'), Z)), j(A + ' M', code.replace('two', 'three'), Z));
  const nested = 'title: Fog\nplace:\n  lat: 1\n'; assert.equal(both(front(nested), front(nested.replace('Fog', 'Mist')), front(nested.replace('1', '2'))), front('title: Mist\nplace:\n  lat: 2\n'), 'theirs is kept as written');
  assert.equal(combine(front(nested), front(nested.replace('1', '3')), front(nested)).clash.unsure, true); assert.equal(both(front('title: Fog\n"x": 1\n'), front('title: M\n"x": 1\n'), front('title: Fog\n"x": 1\n', j(A))), null);
});

test('thousands of random pairs: nothing lost, joined, doubled, or shown to anyone new', () => {
  let seed = 7, made = 0, n = 0; const rnd = k => (seed = (seed * 1103515245 + 12345) % 2147483648) % k, word = who => `${who}${++n}x said ${who}${n}y to them.`;
  const parts = t => t.split(/\n\n/).map(s => s.trim()).filter(Boolean), seen = t => new Set(parts(textFor(t, () => false)));
  for (let i = 0; i < 4000; i++) {
    const list = Array.from({ length: 3 + rnd(6) }, () => word('b')); if (rnd(2)) { const at = rnd(list.length); list.splice(at, 0, '{only members}'); list.splice(at + 2 + rnd(list.length - at - 1), 0, '{end only}'); }
    const edit = who => { const l = [...list]; for (let k = 1 + rnd(3); k--;) { const at = rnd(l.length); [() => { if (!l[at].startsWith('{')) l[at] += ` ${word(who)}`; }, () => l.splice(at, 0, word(who)), () => l.splice(at, 1), () => l.splice(rnd(l.length), 0, ...l.splice(at, 1))][rnd(4)](); if (!l.length) l.push(word(who)); } return j(...l); };
    const b = j(...list), m = edit('m'), t = edit('t'), text = both(b, m, t); if (text === null) continue; made++;
    const now = parts(text), all = [b, m, t].map(x => new Set(parts(x)));
    assert.equal(new Set(now).size, now.length, 'doubled');
    for (const p of now) assert.ok(all.some(s => s.has(p)), `made up: ${p}`);
    for (const p of all[1]) if (!all[0].has(p)) assert.ok(now.includes(p), `mine lost: ${p}`);
    for (const p of all[2]) if (!all[0].has(p)) assert.ok(now.includes(p), `theirs lost: ${p}`);
    if ([b, m, t].some(x => zonesOf(x).some(z => z.problem))) continue;
    const open = new Set([b, m, t].flatMap(x => [...seen(x)])); for (const p of seen(text)) assert.ok(open.has(p), `shown to anyone: ${p}`);
  }
  assert.ok(made > 500, `only ${made} were combined`);
});

test('a comment beside a field that one of them changed is never dropped without a word', () => {
  const b = front('title: Fog # working title\nauthor: ada\n'), theirs = front('title: Fog # working title\nauthor: wren\n');
  for (const mine of ['title: Fog # settled\nauthor: ada\n', 'title: Fog\nauthor: ada\n', 'title: Fog # working title\nauthor: ada # ask first\n']) {
    const r = combine(b, front(mine), theirs); assert.equal(r.text, null, mine); assert.equal(r.clash.unsure, true, mine);
  }
  assert.match(both(b, front('title: Fog # working title\nauthor: ada\n', 'Mine.\n'), front('title: Fog # settled\nauthor: wren\n')), /# settled\nauthor: wren/);   // theirs is kept
  assert.match(both(b, front('title: Mist # working title\nauthor: ada\n'), theirs), /title: Mist # working title\nauthor: wren/);
});
