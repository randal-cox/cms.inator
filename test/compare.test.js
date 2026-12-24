import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareFields, compareText, compareWords } from '../src/content/compare.js';
import { readYaml } from '../src/content/yaml.js';

const side = (words, not) => words.filter(w => w.kind !== not).map(w => w.text).join('');
const kinds = parts => parts.map(p => p.kind).join(' ');

test('word by word, both sides can be put back together exactly', () => {
  for (const [a, b] of [['The clock was wrong.', 'The old clock was right.'], ['', 'New'], ['Gone', ''], ['same', 'same'], ['naïve  café', 'naive café'], ['a b c a b', 'b a b c'], ['潮汐表', '潮汐']]) {
    const w = compareWords(a, b);
    assert.equal(side(w, 'added'), a); assert.equal(side(w, 'removed'), b);
  }
  assert.deepEqual(compareWords('thirty years', 'forty years'), [{ kind: 'removed', text: 'thirty' }, { kind: 'added', text: 'forty' }, { kind: 'same', text: ' years' }]);
});

test('an edited paragraph is shown as edited, and an added one as added', () => {
  const a = 'One stays here.\n\nThe harbour clock was wrong for thirty years.\n\nLast.';
  const b = 'One stays here.\n\nA wholly different thing.\n\nThe harbour clock was wrong for forty years.\n\nLast.';
  assert.equal(kinds(compareText(a, b)), 'same added changed same');
  assert.equal(kinds(compareText(b, a)), 'same removed changed same');
  assert.equal(kinds(compareText('A.\n\nB.', 'A.\n\n\n\nB.\n')), 'same same', 'spacing between paragraphs isn\'t a change');
  assert.equal(kinds(compareText('A\r\n\r\nB', 'A\n\nB')), 'same same');
  assert.equal(kinds(compareText('a: 1\nb: 2\n', 'a: 1\n\nb: 2\n', { by: 'line' })), 'same added same');
});

test('a very long text still gets an answer, quickly', () => {
  const long = n => Array.from({ length: n }, (_, i) => `w${i * 7919 % 10007}`).join(' '), a = long(6000), b = 'x ' + long(5000).split(' ').reverse().join(' ');
  const t = Date.now(), w = compareWords(a, b);
  assert.equal(side(w, 'added'), a); assert.equal(side(w, 'removed'), b);
  compareText(long(300).replaceAll(' ', '\n\n'), long(280).split(' ').reverse().join('\n\n'));
  assert.ok(Date.now() - t < 5000);
});

test('fields are compared as fields, and one it can\'t read is named, not passed over', () => {
  const r = compareFields(readYaml('title: "A"\ndate: 2026-01-01\ntags: [x]\nmap:\n  a: 1\n'), readYaml('title: A\ndate: 2026-02-01\ntags:\n  - x\nnew: 1\nmap:\n  a: 2\n'));
  assert.deepEqual(r.changes.map(c => c.name), ['date', 'new']);
  assert.deepEqual(r.unread, ['map']);
  assert.deepEqual(compareFields(readYaml('map:\n  a: 1\n'), readYaml('map: x\n')), { changes: [], unread: ['map'] }, 'not "from nothing to x"');
});

test('a line added to a list is marked as that line, wherever it goes, and nothing is lost by it', () => {
  const list = ['- **Slub**: wet.', '- **Cotch**: holds.', '- **Sunday mud**: by the car park.'], added = '- **Glimmer**: is mud.';
  for (let at = 0; at <= list.length; at++) {
    const before = list.join('\n'), after = list.toSpliced(at, 0, added).join('\n'), w = compareWords(before, after), runs = w.filter(p => p.kind === 'added');
    assert.deepEqual([runs.length, runs[0].text.trim()], [1, added], `at ${at}`);
    assert.equal(w.filter(p => p.kind !== 'added').map(p => p.text).join(''), before); assert.equal(w.filter(p => p.kind !== 'removed').map(p => p.text).join(''), after);
    const gone = compareWords(after, before).filter(p => p.kind === 'removed'); assert.deepEqual([gone.length, gone[0].text.trim()], [1, added], `gone from ${at}`);
  }
  // Any two texts at all: both can still be put together from the parts, and no two parts of a kind are side by side.
  let seed = 7; const pick = n => (seed = (seed * 48271) % 2147483647) % n, text = () => Array.from({ length: pick(14) }, () => ['- ', '**', 'a', 'b', '\n', ' ', '\n\n', '😀'][pick(8)]).join('');
  for (let n = 0; n < 5000; n++) {
    const a = text(), b = text(), w = compareWords(a, b);
    assert.equal(w.filter(p => p.kind !== 'added').map(p => p.text).join(''), a); assert.equal(w.filter(p => p.kind !== 'removed').map(p => p.text).join(''), b);
    assert.ok(w.every((p, i) => p.text && p.kind !== w[i - 1]?.kind), JSON.stringify([a, b, w]));
  }
});
