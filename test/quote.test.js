// Finding the words a reader means in the text their page was made from, and changing as little as will do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeFor, landed } from '../src/content/quote.js';

const done = (text, quote, wanted) => { const c = changeFor(text, quote, wanted); return 'put' in c ? text.slice(0, c.start) + c.put + text.slice(c.end) : c.found; };

test('only the words that differ are changed, whatever marks are around them', () => {
  assert.equal(done('It was the tide of 1987.', 'tide of 1987', 'tide of 1986'), 'It was the tide of 1986.');
  assert.equal(done('It was *the slow* [tide table](/x/y) then.', 'the slow tide table then', 'the quick tide table then'), 'It was *the quick* [tide table](/x/y) then.');
  assert.equal(done('Nobody **ever** came.', 'Nobody ever came.', 'Nobody never came.'), 'Nobody **never** came.');
  assert.equal(done('He\'d said "no" - twice.', 'He’d said “no” – twice.', 'He’d said “no” – once.'), 'He\'d said "no" - once.');
  assert.equal(done('One line\nand the next.', 'line and the next', 'line, and the next'), 'One line,\nand the next.');
  assert.equal(done('- First\n- Second thing', 'First Second thing', 'First Other thing'), '- First\n- Other thing');
  assert.equal(done('A claim[^1] is made here.', 'claim is made', 'claim was made'), 'A claim[^1] was made here.');
});

test('words can be added or taken out, with no gap left behind', () => {
  assert.equal(done('A very long day.', 'very long', 'long'), 'A long day.'); assert.equal(done('A long day indeed.', 'day indeed', 'day'), 'A long day.');
  assert.equal(done('A long day.', 'long day', 'long hot day'), 'A long hot day.'); assert.equal(done('Hello.', 'Hello.', ''), ''); assert.equal(done('One two.', 'One', 'And one'), 'And one two.');
});

test('it says when it can\'t tell which words are meant, and never guesses', () => {
  assert.equal(done('the tide and the tide', 'the tide', 'a tide'), 2); assert.equal(done('Nothing like it.', 'gone', 'here'), 0); assert.equal(done('A tidetable.', 'tide', 'time'), 0); assert.equal(done('x', '  ', 'y'), 0);
  assert.equal(done('Costs $5 (or so).', 'Costs $5 (or so).', 'Costs $& (or so).'), 'Costs $& (or so).');
});

test('a long quote, or an awkward one, is quick', () => {
  const at = performance.now(), words = 'the tide came in and '.repeat(95).trim();
  for (const [t, q] of [['the tide came in and '.repeat(4000), words + ' x'], ['*'.repeat(200000), '* * * x'], ['[a]('.repeat(50000), 'a a a a x'], ['a '.repeat(30000), 'a '.repeat(900) + 'x'], [' '.repeat(100000) + 'a', 'b a']]) changeFor(t, q, 'z');
  assert.ok(performance.now() - at < 4000, `${Math.round(performance.now() - at)} ms`);
});

test('a change that would break a link, a passage, or a paragraph is left to a person', () => {
  const by = (...a) => changeFor(...a).marked;
  assert.ok(by('See the [tide table](/x) now.', 'table now', 'chart then')); assert.ok(by('A [red](/x) boat.', 'A red boat', 'A boat')); assert.ok(by('One end.\n\nTwo start.', 'end. Two', 'finish. Three'));
  assert.ok(by('A claim[^1] made', 'claim made', 'thing said')); assert.ok(by('{only members}\n\nThe secret word.\n\n{end only}', 'secret word', 'secret {end only} word'));
  assert.equal(done('Nobody **ever** came.', 'Nobody ever came', 'Nobody came'), 'Nobody came.');
});

test('whether a suggestion\'s words made it into a text', () => {
  assert.equal(landed('The *old* moon.', 'the moon', 'old moon'), true); assert.equal(landed('A long day.', 'very long', 'long'), true); assert.equal(landed('A very long day.', 'very long', 'long'), false);
  assert.equal(landed('A long hot day.', 'long', 'long hot'), true); assert.equal(landed('A day.', 'long ', ''), true); assert.equal(landed('Other.', 'x', 'y'), false);
});
