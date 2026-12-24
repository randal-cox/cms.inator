// How a date in an entry is read, and what one that can't be read does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDate } from '../src/content/dates.js';
import { build, NOW, page } from './small-site.js';

test('a date is a real day, with a time and a zone if it likes, and nothing else', () => {
  const same = (text, iso) => assert.equal(readDate(text), Date.parse(iso), text);
  same('2026-12-24', '2026-12-24T00:00:00Z'); same('2026-12-24T09:30', '2026-12-24T09:30:00Z'); same('2026-12-24 09:30:15', '2026-12-24T09:30:15Z');
  same('2026-12-24T09:30:15.5Z', '2026-12-24T09:30:15.500Z'); same('2026-12-24T09:30+02:00', '2026-12-24T07:30:00Z'); same('2028-02-29', '2028-02-29T00:00:00Z');
  assert.equal(readDate(new Date(NOW)), NOW);
  for (const odd of ['15 January', '24 December', 'Spring 2027', '01/12/2027', 'after 3', '2026-12-4', '2027-02-30', '2027-02-29', '2027-13-01', '2026-12-24T24:00', '2026-12-24T09', '2026', '', null, undefined, 20261224, new Date(NaN)]) assert.equal(readDate(odd), null, String(odd));
});

test('an entry whose date can\'t be read is kept off the site, and the build says so', () => {
  const b = build({ 'content/articles/soon.md': page('title: Soon\npublished: 15 January') });
  assert.equal(b.at('/articles/soon/'), undefined); assert.deepEqual(b.problems, []);
  assert.equal(b.notes.length, 1); assert.match(b.notes[0], /^articles\/soon: its date, "15 January", can't be read, so it's kept off the site\. Write "published" as 2026-12-24/);
  assert.deepEqual(build({ 'content/articles/soon.md': page('title: Soon\ndraft: true\npublished: 15 January') }).notes, [], 'a draft is off anyway');
});
