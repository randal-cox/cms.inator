// A small invented site for tests, made in memory from the demo's settings and the entries a test gives. Holds no tests itself.
import fs from 'node:fs';
import { createSite } from '../src/content/site-file.js';
import { createGroups, parseGroup } from '../src/content/groups.js';
import { parseYaml } from '../src/content/yaml-tree.js';
import { readEntry } from '../src/content/entries.js';
import { findLeaks } from '../src/content/leaks.js';
import { buildSite } from '../src/site/build.js';
import { options, works } from '../demo/site/cms/host.js';

const demo = f => fs.readFileSync(new URL(`../demo/${f}`, import.meta.url), 'utf8');
export const NOW = Date.parse('2026-12-24T12:00:00Z'), site = createSite(parseYaml(demo('cms.yml')), parseYaml(demo('admin/config.yml')));
export const groups = createGroups(Object.fromEntries(['admins', 'contributors', 'curators', 'members', 'studio', 'writers'].map(g => [g, parseGroup(g, demo(`content/groups/${g}.yml`))])));
export const page = (fields, body = 'Some words.') => `---\n${fields}\n---\n\n${body}\n`;
const entriesOf = files => Object.entries(files).map(([path, text]) => { const at = site.entryAt(path); return { ...at, path, text, entry: readEntry(at.collection, text) }; });
/** The site built from { path: text }. `at`: a page's HTML. `leaks`: what the leak check says of it. */
export function build(files, more = {}) {
  const entries = entriesOf({ 'content/settings/site.yml': 'title: Kelp\ntagline: A test\n', ...files }), b = buildSite({ site, groups, entries, render: options.render, works, now: NOW, origin: 'https://example.org', ...more });
  return { ...b, at: address => b.files.get(`${address}index.html`), leaks: () => findLeaks({ groups, entries, now: NOW, media: site.media, others: [...b.copies.keys()], files: [...b.files].map(([path, text]) => ({ path, text })) }) };
}
/** An article called X with this text, built. `x`: its page. */
export function article(body, fields = '', others = {}) { const b = build({ 'content/articles/x.md': page(`title: X\npublished: 2026-12-01${fields && `\n${fields}`}`, body), ...others }); return { ...b, x: b.at('/articles/x/') }; }
/** What the leak check says of one file, on a site with these entries. */
export const leaks = (files, path, text) => findLeaks({ groups, entries: entriesOf(files), now: NOW, media: site.media, files: [{ path, text }] });
