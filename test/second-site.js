// A second, invented site, shaped unlike the demo: other collections, other roles, its own pages, and no settings or series.
import { createSite } from '../src/content/site-file.js';
import { simulateSite } from '../src/sim/site.js';
import { ORIGIN } from './browser.js';

const relation = (name, collection, more = {}) => ({ name, label: name[0].toUpperCase() + name.slice(1), widget: 'relation', collection, value_field: '{{slug}}', multiple: true, required: false, ...more });
export const CONFIG = { backend: { name: 'github', repo: 'example/quiet-review' }, media_folder: 'public/images', public_folder: '/images', collections: [
  { name: 'essays', label: 'Essays', label_singular: 'Essay', folder: 'src/essays', fields: [{ name: 'title', label: 'Title', widget: 'string' }, { name: 'summary', label: 'Summary', widget: 'text', required: false }, { name: 'date', label: 'Date', widget: 'datetime', time_format: false, required: false },
    relation('authors', 'humans', { display_fields: ['{{name}}'] }), relation('topics', 'topics', { display_fields: ['{{title}}'] }), { name: 'visibility', label: 'Who can read it', widget: 'string', required: false }, { name: 'draft', label: 'Held back', widget: 'boolean', required: false }, { name: 'body', label: 'Text', widget: 'markdown' }] },
  { name: 'topics', label: 'Topics', label_singular: 'Topic', folder: 'src/topics', fields: [{ name: 'title', label: 'Title', widget: 'string' }, { name: 'body', label: 'Text', widget: 'markdown' }] },
  { name: 'humans', label: 'Humans', label_singular: 'Human', folder: 'data/humans', extension: 'yml', format: 'yaml', fields: [{ name: 'name', label: 'Name', widget: 'string' }, { name: 'bio', label: 'Bio', widget: 'markdown', required: false }, { name: 'visibility', label: 'Who can read it', widget: 'string', required: false }] },
  { name: 'terms', label: 'Glossary', label_singular: 'Term', folder: 'data/terms', extension: 'yml', format: 'yaml', fields: [{ name: 'name', label: 'Term', widget: 'string' }, { name: 'meaning', label: 'Meaning', widget: 'text' }] },
  { name: 'roles', label: 'Roles', label_singular: 'Role', folder: 'data/roles', extension: 'yml', format: 'yaml', fields: [{ name: 'label', label: 'Name', widget: 'string' }] }] };
export const CMS = { groups: 'data/roles', people: 'humans', articles: 'essays', tags: 'topics', dates: 'date', addresses: { essays: '/read/{slug}/', topics: '/topics/{slug}/', humans: '/humans/{slug}/' }, needs: { roles: 'manage-people' } };
export const GROUPS = { board: { label: 'Board', includes: ['desk'], may: ['manage-people'], gate: '/board/' }, desk: { label: 'Editors\' desk', includes: ['authors'], may: ['edit-others', 'mark-ready', 'publish'] }, authors: { label: 'Authors', may: ['open-drafts'] }, friends: { label: 'Friends', gate: '/friends/' } };
const essay = (title, fields, text = 'Some words.') => `---\ntitle: ${title}\n${fields}---\n\n${text}\n`;
export const FILES = {
  'src/essays/on-waiting.md': essay('On waiting', 'date: 2026-11-02\nauthors: [ines]\ntopics: [time]\n'), 'src/essays/on-doors.md': essay('On doors', 'date: 2026-12-01\nauthors: [omar]\ntopics: [time, houses]\n'),
  'src/essays/for-friends.md': essay('For friends', 'date: 2026-12-02\nauthors: [ines]\nvisibility: friends\n'), 'src/essays/next-year.md': essay('Next year', 'date: 2027-01-20\nauthors: [ines]\n'),
  'src/topics/time.md': essay('Time', ''), 'src/topics/houses.md': essay('Houses', ''),
  'data/humans/ines.yml': 'name: Ines Bell\nbio: Ines *waits*.\n', 'data/humans/omar.yml': 'name: Omar Finch\n', 'data/humans/vera.yml': 'name: Vera Lund\nvisibility: friends\n',
  'data/terms/threshold.yml': 'name: Threshold\nmeaning: Where a door is.\n',
  ...Object.fromEntries(Object.entries(GROUPS).map(([id, g]) => [`data/roles/${id}.yml`, `label: ${JSON.stringify(g.label)}\n${g.includes ? `includes: [${g.includes}]\n` : ''}${g.may ? `may: [${g.may}]\n` : ''}${g.gate ? `gate: ${g.gate}\n` : ''}`]))
};
export const PEOPLE = [['bea@example.org', 'Bea Holt', 'board', null], ['dov@example.org', 'Dov Reyes', 'desk', null], ['ines@example.org', 'Ines Bell', 'authors', 'ines'], ['fay@example.org', 'Fay Orr', 'friends', null]];

export async function startSecond({ cms = {}, files = {}, origin = ORIGIN } = {}) {
  const site = simulateSite({ origin, groups: GROUPS, site: createSite({ ...CMS, ...cms }, CONFIG), files: { ...FILES, ...files }, now: () => Date.UTC(2026, 11, 23, 12),
    assets: { fetch: async r => { const p = new URL(r.url).pathname; return p.startsWith('/cms/') || p.startsWith('/missing') ? new Response('', { status: 404 }) : new Response(`<p>The site's own page: ${p}</p>`, { headers: { 'content-type': 'text/html' } }); } } });
  for (const [email, name, group, entry] of PEOPLE) { const id = await site.people.personWithEmail(email); await site.people.rename(id, name); await site.people.setGrant({ actor: null, person: id, group, on: true }); if (entry) await site.people.setEntry({ actor: null, person: id, entry }); }
  return site;
}
