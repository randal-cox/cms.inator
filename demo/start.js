// The demo site: Low Water, an invented magazine, with its people, roles, and work in progress.
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { folderAssets, simulateSite } from '../src/sim/site.js';
import { listFiles, readSite } from '../tools/read-site.js';
import { options, works } from './site/cms/host.js';

const here = p => fileURLToPath(new URL(p, import.meta.url));
export const PEOPLE = [
  ['ada@example.org', 'Ada Quill', 'admins', 'ada'], ['cleo@example.org', 'Cleo Marsh', 'curators', 'cleo'],
  ['wren@example.org', 'Wren Halloran', 'writers', 'wren'], ['tomas@example.org', 'Tomas Vane', 'writers', 'tomas'],
  ['colin@example.org', 'Colin Reed', 'contributors', 'colin'], ['mia@example.org', 'Mia Sands', 'members'], ['nora@example.org', 'Nora Finch', null]
];
const DRAFTS = [
  { by: 'colin', slug: 'the-man-who-counts-geese', action: 'submit', note: 'Is the ending too sudden? I can add a paragraph.', text: `---
title: The man who counts geese
excerpt: Every October, one person walks out at dawn and counts to eleven thousand.
authors: [colin]
tags: [fieldwork, weather]
---

You don't count geese one at a time. You learn what a hundred looks like, and then you count hundreds.

## A hundred

He practises in summer, with rice. A handful on a dark table, a glance, a guess, and then the slow business of checking.

## Dawn

They leave together, and for about four minutes the sky is all geese. He doesn't write anything down until it's over. Then he writes one number, and doesn't change it.
` },
  { by: 'wren', slug: 'a-village-called-nowhere', text: `---
title: A village called Nowhere
excerpt: The first of two promising leads.
published: 2026-12-29
authors: [wren]
tags: [maps]
---

The bus driver had heard of it. That was the first good sign.

Nowhere isn't on [the map that was wrong](/articles/the-wrong-map/) either. The harbour master talks about it in [the long listen](/members/articles/the-long-listen/).

TODO: ring the second lead back.
` },
  { by: 'colin', slug: 'the-names-of-mud', action: 'submit', change: t => t.replace('- **Sunday mud**', '- **Glimmer**: looks like water. Is mud.\n- **Sunday mud**') }
];

const ASKED = [['mia@example.org', 'how-to-read-a-chart-by-touch', 'worn through at two of the buoys', 'worn through at three of the buoys', 'I went and counted. The north one has gone too.'],
  ['nora@example.org', 'how-to-read-a-chart-by-touch', 'the depth at the lowest tide anyone expects', 'the depth at the lowest tide anyone expects', 'Is this the same everywhere? My chart is Dutch.']];

/** `drafts`: also start with some work in progress, for looking round. Tests leave it out. */
export async function startDemo({ origin, drafts = false }) {
  const { site: settings, groups } = readSite(here('.')), files = Object.fromEntries(listFiles(here('.')).filter(f => /^(content|admin|static)\/|^cms\.yml$/.test(f)).map(f => [f, f.startsWith('static/') ? fs.readFileSync(here(f)) : fs.readFileSync(here(f), 'utf8')]));
  const site = simulateSite({ origin, groups: groups.definitions, assets: folderAssets(here('site')), site: settings, files, render: options.render, works,
    visitorOf: async () => crypto.randomUUID() }), ids = {};   // each a new visitor, so signing in over and over while testing isn't held up
  for (const [email, name, group, entry] of PEOPLE) {
    const id = await site.people.personWithEmail(email);
    if (entry) ids[entry] = id;
    await site.people.rename(id, name);
    if (group) await site.people.setGrant({ actor: null, person: id, group, on: true });
    if (entry) await site.people.setEntry({ actor: null, person: id, entry });
  }
  // They've all been here before, so they can be emailed about what's waiting.
  if (drafts) for (const [email] of PEOPLE) { const id = await site.people.personWithEmail(email); await site.people.startSession(id); await site.people.endAllSessions(id); }
  // Work done straight on GitHub: an article several people have added to, and one someone deleted.
  if (drafts) {
    const as = name => ({ name, email: 'someone@example.org' }), at = s => `content/articles/${s}.md`, tide = at('reading-the-tide'), cat = at('the-harbour-cat');
    const paragraphs = site.hub.file(tide).trimEnd().split('\n\n'), last = paragraphs.pop();
    site.hub.push({ [tide]: [...paragraphs, last + ' Ask anyone who has lost a boot to it.', 'Take a pencil, not a phone. A pencil still works after you drop it.'].join('\n\n') + '\n' }, as('Cleo Marsh'));
    site.hub.push({ [tide]: site.hub.file(tide).replace('A pencil still works after you drop it.', 'A pencil floats, and still works after you drop it.') + '\nAnd tell someone when you mean to be back.\n' }, as('Wren Halloran'));
    site.hub.push({ [cat]: '---\ntitle: The harbour cat\nexcerpt: She belongs to nobody, and eats at four houses.\nauthors: [tomas]\ntags: [harbours]\npublished: 2026-05-02\n---\n\nShe belongs to nobody, and eats at four houses.\n' }, as('Tomas Vane'));
    site.hub.push({ [cat]: undefined }, as('Cleo Marsh'));
  }
  if (drafts) for (const d of DRAFTS) {
    const me = await site.people.whoami(await site.people.startSession(ids[d.by])), now = d.change && await site.content.open(me, 'articles', d.slug);
    const { sha } = await site.content.save(me, 'articles', d.slug, { text: d.text ?? d.change(now.text), sha: now?.sha ?? null });
    if (d.action) await site.content.act(me, 'articles', d.slug, { action: d.action, sha, note: d.note });
    await site.people.endAllSessions(ids[d.by]);
  }
  // And two readers have written in.
  if (drafts) for (const [email, slug, quote, text, why] of ASKED) await site.content.suggest(await site.people.whoami(await site.people.startSession(await site.people.personWithEmail(email))), 'articles', slug, { quote, text, why });
  return site;
}
