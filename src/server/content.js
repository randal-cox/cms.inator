/* cms.inator: opening and saving entries as the signed-in person. Decides who may; the repository does the writing. */
import { trusted } from '../html.js';
import { createGroups, parseGroup } from '../content/groups.js';
import { mayEdit, mayOpen, readEntry, visibilityOf } from '../content/entries.js';
import { addressOf, versionsOf } from '../content/access.js';
import { passagesOf, textFor } from '../content/passages.js';
import { readFrontMatter, readYaml, writeFrontMatter, writeYaml } from '../content/yaml.js';
import { joinFrontMatter, splitFrontMatter } from '../content/frontmatter.js';
import { buildSite, inTrash, standing } from '../site/build.js';
import { BUILT_IN, SERIES, menuItem } from '../content/menu.js';
import { BadPicture, cleanPicture, kindOf, pictureLinks, pictureName, plainAddress, picturesIn, sizeIn, TYPES } from '../content/pictures.js';
import { tangled } from '../content/tangled.js';
import { readDate } from '../content/dates.js';
import { unclearDate } from '../content/standing.js';
import { byWords, flat, longDate } from '../content/words.js';
import { countWords } from '../../vendor/draft-inator/editor/words.js';
import { alike } from '../content/alike.js';
import { codeIn, replaceInEntry, wrongWords } from '../content/replace.js';
import { hasWordsOf } from '../content/leaks.js';
import { LASTING, figuresIn, sayOf } from '../content/figure.js';
import { acceptText, creditText } from '../content/credit.js';
import { markArrivals, placeArrivals } from '../content/arrivals.js';
import { findUnfinished, longTexts, placesIn } from '../content/check.js';
import { blobSha, PublishRefused, SaveConflict, toBase64 } from './github.js';
import { copyFile } from './export.js';
import { isLate } from './due.js';
import { Refused } from './people.js';

const MAX_COPY_PICTURES = 25, MAX_COPY_BYTES = 15e6;   // in one exported file
export const MAX_BYTES = 1024 * 1024, MAX_PICTURES = 10, MAX_AT_ONCE = 20;
const NEW_NAME = /^[\p{Ll}\p{Lo}\p{N}]+(-[\p{Ll}\p{Lo}\p{N}]+)*$/u;

/**
 * @param {{ site: object, groups: object, repository: object, index: () => Promise<{ collection, slug, text }[]>, authorEmail: (personId: string) => string }} o
 *   `index`: every published entry, from the site's last build.
 *   `builtAt`: when that was, if the site is built ahead, so what has come due since can be pointed out.
 *   `activity` (createActivity) notes who did what.
 *   `notices` (createNotices) emails the people a draft is waiting for. `later(promise)`: how to let that finish without
 *   keeping the person waiting, where the host can.
 *   `suggestions` (createSuggestions) lets readers suggest changes to what's on the site.
 *   `notes` (createNotes) lets people leave notes on drafts. `render`, how the site turns Markdown into HTML, lets them see
 *   a draft in the site's design; `origin` is the site's address.
 *   `authorEmail`: the address put on commits. Never the person's real one: a repository may be public, and keeps it for good.
 */
// What the last build holds doesn't change, so each text's id is worked out once.
const shas = new Map(); const shaOf = async text => { let s = shas.get(text); if (!s) { if (shas.size > 5000) shas.clear(); shas.set(text, s = await blobSha(text)); } return s; };

export function createContent({ site, groups, repository, index, builtAt = null, authorEmail, now: clock = Date.now, notes = null, suggestions = null, kept = null, activity = null, notices = null, later = p => p, render = null, works, cite, origin = '' }) {
  function locate(name, slug) {
    const collection = site.collection(name), path = collection && site.pathOf(collection, slug);
    if (!path) throw new Refused('There\'s no such entry.', 404);
    return { collection: collection.name, slug, path, of: collection };
  }
  // Judged by the published entry, and by the draft as well, so an unreviewed draft can't widen who may see or edit.
  const versions = (at, now) => [now.published, now.draft ? now.text : null].filter(t => t !== null).map(text => ({ site, collection: at.of, slug: at.slug, entry: readEntry(at.of, text), pictures: picturesOf(text) }));
  // A quoted field can spell any letter as an escape. The page would show the picture all the same, so look at it read that way too.
  const spelled = text => text.replace(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|U([\da-fA-F]{8})|(\/)|\r?\n[ \t]*)/g, (m, x, u, l, slash) => { const n = parseInt(x ?? u ?? l, 16); return slash ?? (n <= 0x10ffff ? String.fromCodePoint(n) : ''); });
  const picturesOf = text => { if (!site.media) return []; const plain = spelled(text); return [...new Set([text, ...(plain === text ? [] : [plain])].flatMap(t => picturesIn(t, site.media.address)))]; };
  /** "Approved" is for the text that was read. One changed since, on GitHub or in the moment it was approved, is in review again. An approval given elsewhere has no record here, and stands. */
  const stageNow = (pr, approved, sha) => (pr?.stage === 'ready' && approved && approved !== sha ? { ...pr, stage: 'review' } : pr);

  const open = async (me, name, slug, asked) => (await look(me, name, slug, asked)).seen;
  /** What open() gives, as `seen`, and the versions it was judged by. */
  async function look(me, name, slug, { apart = false } = {}) {
    const at = locate(name, slug), now = await repository.load(at, { apart }), all = versions(at, now);
    if (now.text === null) throw new Refused('There\'s no such entry.', 404);
    if (now.pr?.stage === 'ready' && activity) now.pr = stageNow(now.pr, (await activity.decisions(at)).findLast(d => d.action === 'approve')?.revision, now.sha);
    // The same answer as for an entry that doesn't exist, so a title in an address can't be tested for.
    if (!all.every(v => mayOpen(me, v))) throw new Refused('There\'s no such entry.', 404);
    const editable = all.every(v => mayEdit(me, v)), site_ = now.published === null ? null : standing(all[0].entry, clock()), trashed = now.published !== null && inTrash(all[0].entry);
    // It has a page once the site has been built with it. Until then there's nothing there to look at.
    const built = now.published === null || site_ !== 'published' ? null : (await index()).find(e => e.collection === at.collection && e.slug === slug), was = built && readEntry(at.of, built.text);
    const { address: next } = now.published === null ? { address: null } : addressOf(groups, at.of, slug, all[0].entry), address = was && standing(was, builtAt ?? clock()) === 'published' && addressOf(groups, at.of, slug, was).address === next ? next : null;
    const asked = suggestions && now.published !== null && editable && !trashed;
    if (asked && !now.draft) await suggestions.settle(at, now);
    const seen = { collection: at.collection, slug, text: now.text, sha: now.sha, draft: now.draft, pr: now.pr, mayEdit: editable && !trashed, trashed, onSite: site_, address: site_ === 'published' ? address : null, soon: site_ === 'published' && !!next && !address, actions: editable ? actionsFor(me, at.of, now, site_, trashed) : [], access: accessOf(all.at(-1)),
      notes: notes && now.draft && editable ? await notes.on(at) : [], mayNote: !!notes && now.draft && editable, suggestions: asked ? await suggestions.on(at) : [], preview: !!render && previewable(at.of),
      // What both began from may have been for fewer people than either is now.
      ...(apart && { apart: now.apart && seenBy(me, at, now.apart.base) && editable && !trashed ? now.apart : null }) };
    return { seen, all };
  }

  const seenBy = (me, at, text) => mayOpen(me, { site, collection: at.of, slug: at.slug, entry: readEntry(at.of, text) });
  /** What this person may do with an entry they may edit, besides saving. act() asks this same question again. */
  function actionsFor(me, of, now, onSite, trashed) {
    const may = p => me.may.includes(p);
    if (now.pr) return [now.pr.stage === 'draft' && !may('publish') && 'submit', now.pr.stage === 'review' && may('mark-ready') && 'approve', now.pr.stage !== 'draft' && 'return', may('publish') && 'publish', 'discard'].filter(Boolean);
    if (now.draft) return ['discard'];   // a save that was cut short
    if (!may('publish') || !of.fields.some(f => f.name === 'draft')) return [];
    if (trashed) return ['untrash'];
    // Accounts point at people's pages by name, so those keep theirs.
    return onSite ? [onSite === 'off' ? 'republish' : 'unpublish', of.address && of.name !== site.people && 'rename', of.part === 'tags' && 'combine', 'trash'].filter(Boolean) : [];
  }

  /** Who may read an entry, and who may change it, in words. */
  function accessOf({ collection, entry }) {
    const v = visibilityOf(entry), { passages, problem } = passagesOf(entry), label = id => groups.get(id)?.label ?? id, list = key => (entry.unreadable.includes(key) ? [] : [].concat(entry.values[key] ?? []).map(String));
    const isIn = (g, ids) => groups.expand([g.id]).some(x => ids.includes(x)), reach = ids => groups.list.filter(g => isIn(g, ids)).map(g => g.label);
    const whole = groups.list.filter(g => !problem && (v.kind !== 'groups' || isIn(g, v.groups)) && passages.every(p => isIn(g, p.groups)));   // as mayOpen has it
    return { read: v.kind === 'groups' ? reach(v.groups) : [v.kind === 'unlisted' ? 'Anyone with the address' : 'Everyone'], ...(passages.length && { parts: whole.length ? whole.map(g => g.label) : ['No one group'] }),
      edit: { roles: groups.list.filter(g => (whole.includes(g) || groups.permissions([g.id]).includes('manage-people')) && groups.permissions([g.id]).includes('edit-others') && (!collection.needs || groups.permissions([g.id]).includes(collection.needs))).map(g => g.label), names: [...new Set([...list('authors'), ...list('author'), ...list('editors')])].map(id => groups.get(id) ? label(id) : id) } };
  }

  const fieldsOf = (of, text) => (of.kind === 'data' ? readYaml(text) : readFrontMatter(splitFrontMatter(text).frontMatter)).values;
  function withFields(of, text, changes) {
    if (of.kind === 'data') return writeYaml(text, changes);
    const { frontMatter, body } = splitFrontMatter(text);
    return joinFrontMatter({ frontMatter: writeFrontMatter(frontMatter, changes), body });
  }

  /**
   * Submit, approve, return, publish, discard, unpublish, republish, trash, untrash, rename (to `to`), or combine (into `to`). `sha` is the version the person was looking at.
   * Publishing needs `publish` and the right to edit this entry, so a role with only the first publishes only its own.
   */
  async function act(me, name, slug, { action, sha, to, note }) {
    const from = slug;
    const at = locate(name, slug), { seen, all } = await look(me, name, slug);
    if (!seen.mayEdit && !seen.trashed) throw new Refused('You can\'t change this entry. Ask one of its authors or an editor.', 403);
    if (!seen.actions.includes(action)) throw new Refused('That can\'t be done now. Reload to see where this entry stands.', 409);
    if (sha !== seen.sha) throw new SaveConflict();
    const said = notes?.check(note); if (said) named(me);
    const stage = { submit: 'review', approve: 'ready', return: 'draft' }[action]; let decided = seen.sha, lost = false;
    try {
      if (stage) {
        await repository.setStage(at, stage);
        // Someone may have saved in that moment. An approval is for the text that was read, so it doesn't stand for theirs.
        if (action === 'approve' && (await repository.load(at)).sha !== sha) { await repository.setStage(at, 'review'); throw new SaveConflict(); }
        if (said) await notes.add(at, { person: me.person.id, text: said, action }).catch(e => { lost = true; console.error('cms.inator: this was done, but its note wasn\'t kept:', e?.message); }); }
      else if (action === 'discard') await repository.discard({ ...at, sha: seen.sha });
      else if (action === 'rename') { await rename(me, at, seen, to); slug = to; }
      else if (action === 'combine') await combine(me, at, { seen, all }, to);
      else {
        // Published without a date: it's today's. Taken off, or put back: a small change of its own, in the history like any other.
        const today = new Date(clock()).toISOString().slice(0, 10), values = fieldsOf(at.of, seen.text);
        const changes = { unpublish: { draft: true }, trash: { draft: true, trashed: today }, untrash: { trashed: undefined } }[action] ?? { ...Object.fromEntries(Object.keys(values).filter(k => k.toLowerCase() === 'draft' && values[k] !== false).map(k => [k, undefined])), ...(at.of.fields.some(f => f.name === at.of.dates) && !values[at.of.dates] && { [at.of.dates]: today }) };
        decided = await publishWith(me, at, seen, changes);
      }
    } catch (e) { if (e instanceof PublishRefused) throw new Refused(e.message, 409); throw e; }
    // It's done by now, so nothing that goes wrong here may say it wasn't.
    if (kept && action === 'rename') await kept.moved(at, slug).catch(e => console.error('cms.inator: kept versions weren\'t moved to the new address:', e?.message));
    if (suggestions && ['publish', 'discard', 'rename'].includes(action)) await (action === 'publish' ? suggestions.published(at) : action === 'discard' ? suggestions.discarded(at) : suggestions.moved(at, slug)).catch(e => console.error('cms.inator: suggestions weren\'t brought up to date:', action, e?.message));
    await noted(me, action, name, slug, action === 'rename' ? from : action === 'combine' ? to : '', ['approve', 'return', 'publish'].includes(action) ? decided : null);
    const after = await open(me, name, slug).catch(e => { if (e instanceof Refused && e.status === 404) return { gone: true }; console.error('cms.inator: this was done, but couldn\'t be read again:', action, e?.message); return { done: true }; });
    await tell(me, action, at, all, { after, noted: !!said && !lost });
    if (lost) throw new Refused(`${action === 'return' ? 'It was sent back' : 'That was done'}, but your note couldn't be kept. Reload, then add it again under Notes.`, 503);
    return after;
  }

  /**
   * Email whoever should know what was just done to a draft: the people it now waits for, and the people working on it.
   * Each has to be able to open every version of it, by the same rules as when they ask for it themselves.
   */
  async function tell(me, event, at, all, { after = null, noted = false } = {}) {
    if (!notices || !['submit', 'approve', 'return', 'publish', 'discard', 'note', 'suggest'].includes(event)) return;
    const work = async () => {
      const { entry } = all.at(-1), names = ['authors', 'author', 'editors'].flatMap(k => (entry.unreadable.includes(k) ? [] : [].concat(entry.values[k] ?? []).map(String)));
      const busy = new Set([...await activity?.workers(at) ?? [], ...(event === 'note' ? await notes.writers(at) : [])]);
      const waits = { submit: ['mark-ready', 'publish'], approve: ['publish'] }[event] ?? [];
      await notices.tell({ event, by: me.person, at, noted, entry: { title: entry.values.title ?? entry.values.name ?? at.slug, one: at.of.one, open: all.every(v => visibilityOf(v.entry).kind !== 'groups') },
        link: after?.gone ? '/you/contributing/' : event === 'publish' && after?.address ? after.address : `/cms/edit/${at.collection}/${encodeURIComponent(at.slug)}`,
        on: event === 'publish' && after?.onSite === 'scheduled' ? longDate(readDate(fieldsOf(at.of, after.text)[at.of.dates])) : null,
        kindsFor: who => (!all.every(v => mayOpen(who, v)) ? [] : [waits.some(p => who.may.includes(p)) && all.every(v => mayEdit(who, v)) && 'review', event !== 'submit' && (busy.has(who.person.id) || names.includes(who.person.entry)) && 'work'].filter(Boolean)) });
    };
    await later(work().catch(e => console.error('cms.inator: this was done, but nobody was emailed:', event, e?.name)));
  }

  const noted = (me, action, collection, slug, detail = '', revision = null) => activity?.add({ actor: me.person.id, action, collection, slug, detail, revision });
  const named = me => { if (!me.person.name) throw new Refused('Add your name on your profile first, so people know who wrote this.', 403); };
  /** Suggest a change to something on the site. Anyone signed in may, about any page they can read: `quote` is what it says, `text` what it could. */
  async function suggest(me, name, slug, { quote, text, why }) {
    const gone = new Refused('There\'s no such page.', 404), at = locate(name, slug), page = suggestions && (await index()).find(e => e.collection === at.collection && e.slug === at.slug);
    // Asked of the site as it was built, the page they're looking at. GitHub isn't asked, so nobody can use up the site's share of it from here.
    const entry = page && readEntry(at.of, page.text); if (!entry || standing(entry, clock()) !== 'published') throw gone;
    // Their page is one of the entry's versions, and which one makes no difference. The answer's the same as for a page that isn't there.
    if (!versionsOf(groups, at.of, slug, entry).versions.some(x => !x.gate || groups.mayRead(x.address, me.granted))) throw gone;
    named(me);
    const said = { quote: suggestions.words(quote, 'What it says now'), text: suggestions.words(text, 'What it should say'), why: suggestions.words(why, 'Your reason') };
    if (!said.quote) throw new Refused('Say which words you mean.');
    if (said.quote === said.text && !said.why) throw new Refused('Change the words, or say what\'s wrong with them.');
    await suggestions.add(at, { person: me.person.id, ...said });
    // Who may be told depends on the entry as it is now, draft and all.
    if (notices) await later(repository.load(at).then(now => now.published !== null && tell(me, 'suggest', at, versions(at, now))).catch(e => console.error('cms.inator: a suggestion came in, but nobody was emailed:', e?.name)));
    return { sent: true };
  }
  /** Turn one down, with a few words for whoever sent it, or none. */
  async function decline(me, name, slug, { id, reply }) {
    const at = locate(name, slug), { seen } = await look(me, name, slug);
    if (!suggestions || !seen.mayEdit) throw new Refused('Only people who may change this can answer a suggestion.', 403);
    if (!await suggestions.decline(at, { id, by: me.person.id, reply: suggestions.words(reply, 'Your answer') })) throw new Refused('That suggestion isn\'t waiting any more.', 409);
    return { suggestions: await suggestions.on(at) };
  }
  /** What became of this person's own, each with its page if they can still read it. */
  async function suggested(me) {
    const [own, published] = suggestions ? await Promise.all([suggestions.of(me.person.id), index()]) : [[], []];
    return own.map(({ collection, slug, ...s }) => {
      const of = site.collection(collection), e = of && published.find(x => x.collection === collection && x.slug === slug), entry = e && readEntry(of, e.text);
      const seen = entry && standing(entry, clock()) === 'published' ? versionsOf(groups, of, slug, entry).versions.filter(x => !x.gate || groups.mayRead(x.address, me.granted)) : [];
      return { ...s, page: seen.length ? { title: String(entry.values.title ?? entry.values.name ?? slug), address: seen.at(-1).address } : null };
    });
  }
  const withdraw = async (me, id) => !!await suggestions?.withdraw(me.person.id, id);

  /** Leave a note on a draft, for the others who may change it. */
  async function note(me, name, slug, { text }) {
    const at = locate(name, slug), { seen, all } = await look(me, name, slug);
    if (!seen.mayNote) throw new Refused(seen.draft ? 'Only people who may change this can leave a note.' : 'Notes go with a draft, and there\'s none waiting here.', seen.draft ? 403 : 409);
    named(me);
    const said = notes.check(text); if (!said) throw new Refused('Write something first.');
    await notes.add(at, { person: me.person.id, text: said });
    await tell(me, 'note', at, all);
    return { notes: await notes.on(at) };
  }

  const knotIn = ({ collection, entry }) => [entry.body ?? '', ...longTexts(collection, entry.values)].map(tangled).find(Boolean);
  /** People whose own page isn't for everyone. A page made for someone who can't open it mustn't name them either. */
  const hiddenPeople = list => list.filter(e => e.collection.part === 'people' && visibilityOf(e.entry).kind !== 'public').map(e => e.slug);
  const previewable = of => !!of.address || of.name === 'settings';
  /**
   * An entry's page as it would be if it were published now, for someone who may open it. The rest of the page is the
   * site as it is, without the restricted entries this person can't open.
   */
  async function preview(me, name, slug, { as = null } = {}) {
    const at = locate(name, slug), seen = await open(me, name, slug);
    if (!render || !previewable(at.of)) throw new Refused('This has no page of its own to preview.', 404);
    const rest = (await index()).map(e => ({ collection: site.collection(e.collection), slug: e.slug, text: e.text })).filter(e => e.collection && !(e.collection === at.of && e.slug === slug)).map(e => ({ ...e, entry: readEntry(e.collection, e.text) }));
    const entries = rest.filter(e => visibilityOf(e.entry).kind !== 'groups' || mayOpen(me, { site, ...e }));
    const entry = readEntry(at.of, seen.text), mine = picturesOf(seen.text), { versions, problem } = at.of.address ? versionsOf(groups, at.of, slug, entry) : { versions: [{ address: '/', gate: null }] };
    const now = versions.find(v => (v.gate?.id ?? '') === as) ?? versions[0], address = now?.address;
    if (problem) throw new Refused(`This can't be shown: ${problem}.`);
    const knot = knotIn({ collection: at.of, entry }); if (knot) throw new Refused(`This can't be shown: its text ${knot}.`);
    const { files } = buildSite({ site, groups, entries: [...entries, { collection: at.of, slug, entry }], render, works, cite, now: clock(), origin, lazy: true, unnamed: hiddenPeople(rest),
      preview: { collection: at.of.name, slug, versions: versions.map((v, i) => ({ label: v.gate?.label ?? 'Everyone', href: `?as=${i ? v.gate.id : ''}`, now: v === now })), back: `/cms/edit/${name}/${encodeURIComponent(slug)}`, pictureAt: p => (mine.includes(p) ? `/cms/media/${name}/${encodeURIComponent(slug)}/${p.slice(site.media.address.length + 1)}` : null) } });
    const html = files.get(`${address}index.html`), cover = files.get(`${address}cover.svg`);
    if (!html) throw new Refused('This has no page of its own to preview.', 404);
    return cover ? html.replaceAll(`src="${address}cover.svg"`, `src="data:image/svg+xml,${encodeURIComponent(cover)}"`) : html;
  }

  /** The whole site as it would be built with these entries, and what's unfinished in any of them, as this person may know it. */
  function checker(me, entries, preview = null) {
    const built = render ? buildSite({ site, groups, entries, render, works, cite, now: clock(), origin, preview, lazy: true }) : null, files = built?.files ?? null;
    const menu = built?.notes.filter(n => n.startsWith('The menu\'s ')) ?? [];
    const named = (collection, slug) => {
      const of = site.collection(collection); if (!of?.address) return null;   // a role, say, which has no page
      const e = entries.find(x => x.collection === of && x.slug === slug), v = e?.entry.values, kind = e && visibilityOf(e.entry).kind;
      return { label: String(e && mayOpen(me, { site, ...e }) ? v.title ?? v.name ?? slug : slug), ...(on => ({ onSite: on && kind === 'public', some: on && kind !== 'public' && mayOpen(me, { site, ...e }) }))(!!e && standing(e.entry, clock()) === 'published') };
    };
    // A page can ask to be in the menu, but a menu written out in the settings is the whole menu.
    const written_ = entries.find(e => e.collection.part === 'settings' && Array.isArray(e.entry.values.menu))?.entry.values.menu.map(x => menuItem(x)?.to);
    const unlisted = e => (written_ && e.collection.part !== 'settings' && e.entry.values.menu === true && e.collection.fields.some(f => f.name === 'menu' && f.widget === 'boolean') && !written_.includes(e.collection.address?.replaceAll('{slug}', e.slug)) ? ['It asks to be in the menu, but the menu is written out in the site\'s settings. Add it there.'] : []);
    return e => {
      if (e.collection.part === 'settings') return menu;
      const { versions, problem } = versionsOf(groups, e.collection, e.slug, e.entry), told = passagesOf(e.entry).problem, unclear = e.collection.address && unclearDate(e.entry), late = unclear ? [`${unclear[0].toUpperCase()}${unclear.slice(1)}.`] : [];
      const one = (entry, address) => findUnfinished({ collection: e.collection, entry, named, render, works: cite ? null : works, ...(files && address && { place: placesIn({ files, groups, origin, address, mayRead: p => groups.mayRead(p, me.granted) }) }) });
      if (problem || !versions.length) return [...(problem ? [`This can't go on the site: ${problem}.`] : []), ...late, ...(told ? [] : one(e.entry, null))];
      // What some readers get may have a mistake that others never see.
      return [...new Set([...late, ...unlisted(e), ...versions.flatMap(v => one({ ...e.entry, body: textFor(e.entry.body, v.sees) }, v.address))])];
    };
  }
  const onSite = async () => (await current()).map(e => ({ collection: e.of, slug: e.slug, text: e.text })).filter(e => site.pathOf(e.collection, e.slug)).map(e => ({ ...e, entry: readEntry(e.collection, e.text) }));

  /** What's unfinished in an entry as it was last saved. It only advises: act() publishes whatever this says. */
  async function check(me, name, slug) {
    const at = locate(name, slug), seen = await open(me, name, slug), mine = { collection: at.of, slug, entry: readEntry(at.of, seen.text) };
    return { found: checker(me, [...(await onSite()).filter(e => !(e.collection === at.of && e.slug === slug)), mine], { collection: at.of.name, slug, pictureAt: () => null })(mine) };
  }

  /** The same for everything on the site, or about to be, that this person may change: [{ collection, slug, title, found }]. */
  async function unfinished(me) {
    const all = await onSite(), look = checker(me, all);
    return all.filter(e => (standing(e.entry, clock()) !== 'off' || (e.collection.address && unclearDate(e.entry))) && mayEdit(me, { site, ...e })).map(e => ({ collection: e.collection.name, slug: e.slug, values: e.entry.values, found: look(e) })).filter(e => e.found.length);
  }

  /** Publish an entry as it was seen, with these fields changed. The caller has asked whether they may. Gives the revision that went out. */
  /**
   * What finding `find` and putting `put` instead would change, in what's on the site or off it and is this person's to publish:
   * { entries: [{ collection, slug, title, sha, changes, left }], waiting: titles with a draft in the way, left: entries with it only where it isn't prose }.
   */
  async function replacing(me, asked, only = null) {
    if (!me.may.includes('publish')) throw new Refused('Only people who may publish can change several entries at once.', 403);
    const wrong = wrongWords(asked); if (wrong) throw new Refused(wrong);
    return sweep(me, (of, seen) => replaceInEntry(of, seen, asked), only);
  }
  /** `change` gives what it would do to one entry: { changes, fields, body, left }. This keeps to what's this person's to publish, and that reads back as meant. */
  async function sweep(me, change, only = null) {
    const kinds = new Set(collections(me).filter(c => !['roles', 'settings'].includes(c.part)).map(c => c.name)), drafts = new Set((await repository.drafts()).map(d => `${d.collection}/${d.slug}`)), out = { entries: [], waiting: [], left: [] };
    for (const e of await current(c => kinds.has(c.name) && c.fields.some(f => f.name === 'draft'))) {
      const id = `${e.of.name}/${e.slug}`; if (only && !only.has(id)) continue;
      const entry = readEntry(e.of, e.text), at = { site, collection: e.of, slug: e.slug, entry }; if (inTrash(entry) || !mayOpen(me, at) || !mayEdit(me, at) || passagesOf(entry).problem) continue;
      const r = change(e.of, { values: entry.values, body: e.of.kind === 'data' ? '' : splitFrontMatter(e.text).body }), about = { collection: e.of.name, slug: e.slug, title: String(entry.values.title ?? entry.values.name ?? e.slug) };
      if (!r.changes.length) { if (r.left) out.left.push(about); continue; }
      if (drafts.has(id)) { out.waiting.push(about); continue; }
      let text = withFields(e.of, e.text, r.fields); if (e.of.kind !== 'data') text = joinFrontMatter({ frontMatter: splitFrontMatter(text).frontMatter, body: r.body });
      // It has to read back as meant: the same but for those words, and for the same people.
      const then = readEntry(e.of, text), whole = v => JSON.stringify([visibilityOf(v), passagesOf(v).problem, passagesOf(v).passages.map(p => p.groups)]), rest = v => JSON.stringify(Object.entries(v.values).filter(([k]) => !Object.hasOwn(r.fields, k) && k !== 'body'));
      if (whole(then) !== whole(entry) || rest(then) !== rest(entry) || Object.entries(r.fields).some(([k, v]) => then.values[k] !== v) || knotIn(at) !== knotIn({ ...at, entry: then }) || new TextEncoder().encode(text).length > MAX_BYTES) { out.left.push(about); continue; }
      out.entries.push({ ...about, sha: e.sha, path: e.path, text, changes: r.changes, left: r.left, ...(r.same && { same: true }) });
    }
    const by = (a, b) => a.title.localeCompare(b.title); out.entries.sort(by); out.waiting.sort(by); out.left.sort(by);
    return out;
  }
  /** Do it, in the entries picked, as they were when they were looked at: [{ id: "collection/slug", sha }]. One change on GitHub: all of them, or none. */
  async function replaceAll(me, asked, picks) {
    const { entries, places } = await together(me, picks, only => replacing(me, asked, only), 'replace', 'Change words');
    return { entries, places };
  }
  async function together(me, picks, find, action, what) {
    if (!me.person.name) throw new Refused('Add your name on your account page first, so your edits carry it.', 403);
    if (!picks.length) throw new Refused('Tick at least one first.');
    if (picks.length > MAX_AT_ONCE) throw new Refused(`Change up to ${MAX_AT_ONCE} at a time.`);
    const shas = new Map(picks.map(p => [p.id, p.sha])), all = (await find(shas)).entries, moved = new Refused('One of those has changed since you looked, so nothing was changed. Look again first.', 409);
    if (all.length !== shas.size || all.some(e => shas.get(`${e.collection}/${e.slug}`) !== e.sha)) throw moved;
    const entries = all.filter(e => !e.same); if (!entries.length) throw new Refused('They already say that, so there was nothing to change.');
    try {
      await repository.together({ name: `${action}-${entries[0].sha.slice(0, 12)}`, message: `${what} in ${entries.length === 1 ? `${site.collection(entries[0].collection).one.toLowerCase()} "${entries[0].slug}"` : `${entries.length} entries`}`, author: { name: me.person.name, email: authorEmail(me.person.id) },
        files: entries.map(({ path, sha, text }) => ({ path, sha, text })) });
    } catch (e) { if (e instanceof SaveConflict) throw moved; if (e instanceof PublishRefused) throw new Refused(e.message, 409); throw e; }
    for (const e of entries) await noted(me, action, e.collection, e.slug);
    return { entries: entries.map(({ collection, slug, title }) => ({ collection, slug, title })), places: entries.reduce((n, e) => n + e.changes.length, 0) };
  }

  async function publishWith(me, at, seen, changes) {
    let last = seen.sha, ours = false;
    // Roles that have changed since the last build count too, so ask about them as they are now.
    if (at.of.folder === site.groupsFolder) { const roles = await current(c => c === at.of); stillManages(me, () => Object.fromEntries(roles.map(e => [e.slug, parseGroup(e.slug, e.text)])), at.slug, withFields(at.of, seen.text, changes)); }
    const text = withFields(at.of, seen.text, changes);
    try {
      if (text !== seen.text) { ours = !seen.draft; last = await blobSha(text); await save(me, at.collection, at.slug, { text, sha: seen.sha }, { ours: true }); }
      await repository.publish({ ...at, sha: last, media: site.media?.folder });
    } catch (e) {
      // Or the entry is left with a draft nobody wrote, or a draft with a date nobody gave it and its approval gone. Each asks for the version it means, so nobody else's work is touched.
      if (ours) await repository.discard({ ...at, sha: last }).catch(() => {});
      else if (last !== seen.sha) await save(me, at.collection, at.slug, { text: seen.text, sha: last }, { ours: true }).then(() => seen.pr && repository.setStage(at, seen.pr.stage)).catch(x => console.error('cms.inator: a draft wasn\'t put back as it was:', x?.message));
      throw e;
    }
    return last;
  }

  /** Refuse a change to a role that has a mistake in it, or that would leave the person making it unable to undo it. */
  function stillManages(me, others, slug, text) {
    let next; try { next = createGroups({ ...others(), [slug]: parseGroup(slug, text) }); } catch (e) { throw new Refused(e.message); }
    if (!next.permissions(me.granted).includes('manage-people')) throw new Refused('That would stop you managing people, so you couldn\'t undo it. Ask another admin to do it, or give another of your roles that permission first.', 409);
  }

  const taken = slug => new Refused(`"${slug}" is an address the site uses itself. Choose another.`);
  /** Whether that address is one the site uses itself, in whatever capitals: some file systems and readers don't tell them apart. */
  const reserved = (of, slug) => { const a = of.address?.replaceAll('{slug}', slug).toLowerCase() ?? '', own = [...BUILT_IN.map(([x]) => x), ...(site.collection('series') ? [SERIES[0]] : []), ...groups.list.map(g => g.gate).filter(Boolean)];
    return /^\/(account|api|you|cms|theme|sim|search)\//.test(a) || (!!site.media && a.startsWith(site.media.address.toLowerCase() + '/')) || own.some(x => x.toLowerCase() === a); };

  /** Give a published entry another address. Its old one goes in `formerly`, and sends readers on. */
  async function rename(me, at, seen, to) {
    if (!me.person.name) throw new Refused('Add your name on your account page first, so your edits carry it.', 403);
    if (typeof to !== 'string' || !NEW_NAME.test(to)) throw new Refused('Use small letters, numbers, and single hyphens.');
    if (to === at.slug) throw new Refused('That\'s its address already.');
    if (reserved(at.of, to)) throw taken(to);
    const next = locate(at.collection, to);
    if ((await repository.load(next)).text !== null) throw new Refused('Another entry has that address. Choose another.', 409);
    const { uses, problem } = await usesOf(me, at.of, at.slug); if (problem) throw new Refused(problem, 409);
    const { values, unreadable } = readEntry(at.of, seen.text);
    if (unreadable.includes('formerly')) throw new Refused('Its old addresses ("formerly") are written in a way that can\'t be read here. Change it on GitHub.');
    const was = [...new Set([...[].concat(values.formerly ?? []).map(String), at.slug])].filter(s => s !== to);
    await repository.move({ ...at, to: next.path, sha: seen.sha, text: withFields(at.of, seen.text, { ...swapped(at.of, seen.text, at.of, at.slug, to), formerly: was }),
      others: uses.map(u => ({ path: u.path, sha: u.sha, text: withFields(u.of, u.text, swapped(u.of, u.text, at.of, at.slug, to)) })), message: `Move ${at.of.one.toLowerCase()} "${at.slug}" to "${to}"`, author: { name: me.person.name, email: authorEmail(me.person.id) } });
  }

  /**
   * Make two tags one. Everything that uses this one uses `to` instead, its addresses send readers there, and its own page goes to the
   * trash, so its words can still be read. All of it or none, in one step.
   */
  async function combine(me, at, { seen, all }, to) {
    if (!me.person.name) throw new Refused('Add your name on your account page first, so your edits carry it.', 403);
    const one = at.of.one.toLowerCase();
    if (typeof to !== 'string' || !to) throw new Refused(`Choose the ${one} to combine it with.`);
    if (to === at.slug) throw new Refused(`Choose another ${one}: that's the same one.`);
    const other = await look(me, at.collection, to).catch(e => { if (e instanceof Refused && e.status === 404) throw new Refused(`There's no such ${one}. Choose another.`, 404); throw e; });
    const into = other.seen, whom = v => { const { kind, groups: g } = visibilityOf(v.at(-1).entry); return JSON.stringify([kind, [...g ?? []].sort()]); };
    if (!into.mayEdit) throw new Refused(`You can't change the ${one} you chose. Ask an editor.`, 403);
    if (into.draft) throw new Refused(`The ${one} you chose has a draft waiting. Publish or discard it first.`, 409);
    if (into.onSite !== 'published' || !into.actions.includes('combine')) throw new Refused(`The ${one} you chose isn't on the site. Put it there first, or choose another.`, 409);
    // An old address is said in public, and a change of tag shows an entry on another page: neither may happen across audiences.
    if (whom(all) !== whom(other.all)) throw new Refused(`These two aren't for the same readers. Give them the same audience first.`, 409);
    const { uses, problem } = await usesOf(me, at.of, at.slug, 'it can\'t be combined'); if (problem) throw new Refused(problem, 409);
    const next = locate(at.collection, to), mine = readEntry(at.of, seen.text), theirs = readEntry(at.of, into.text);
    if ([mine, theirs].some(e => e.unreadable.includes('formerly'))) throw new Refused('Old addresses ("formerly") are written in a way that can\'t be read here. Change them on GitHub.');
    const old = e => [].concat(e.values.formerly ?? []).map(String), was = [...new Set([...old(theirs), ...(seen.onSite === 'published' ? [...old(mine), at.slug] : [])])].filter(s => s !== to);
    // If the one that stays names the one that goes, that would leave it naming itself.
    const related = Object.fromEntries(Object.entries(swapped(at.of, into.text, at.of, at.slug, to)).map(([f, v]) => [f, Array.isArray(v) && v.some(s => s !== to) ? v.filter(s => s !== to) : undefined]));
    await repository.together({ name: `combine-${at.slug}-${seen.sha.slice(0, 12)}`, message: `Combine ${one} "${at.slug}" into "${to}"`, author: { name: me.person.name, email: authorEmail(me.person.id) }, free: [at, next], files: [
      { path: at.path, sha: seen.sha, text: withFields(at.of, seen.text, { draft: true, trashed: new Date(clock()).toISOString().slice(0, 10), ...(seen.onSite === 'published' && old(mine).length && { formerly: undefined }) }) },
      { path: next.path, sha: into.sha, text: withFields(at.of, into.text, { ...related, ...(was.length && { formerly: was }) }) },
      ...uses.filter(u => u.path !== next.path).map(u => ({ path: u.path, sha: u.sha, text: withFields(u.of, u.text, swapped(u.of, u.text, at.of, at.slug, to)) }))].filter((f, i) => i !== 1 || f.text !== into.text) });
  }

  const relations = (c, to) => c.fields.filter(f => f.widget === 'relation' && f.collection === to.name).map(f => f.name);
  /** An entry's relations to `to` with one address changed for another. {} if it doesn't name it. */
  function swapped(of, text, to, slug, next) {
    const { values } = readEntry(of, text), out = {};
    for (const f of relations(of, to)) {
      const all = [].concat(values[f] ?? []).map(String); if (!all.includes(slug)) continue;
      const changed = [...new Set(all.map(s => (s === slug ? next : s)))]; out[f] = Array.isArray(values[f]) ? changed : changed[0];
    }
    return out;
  }

  /** The site's entries as they are this moment, which the last build may not have caught up with. */
  async function current(wanted = () => true) {
    const built = new Map((await index()).map(e => [`${e.collection}/${e.slug}`, e.text])), out = [];
    for (const { path, sha } of await repository.listing()) {
      const found = site.entryAt(path); if (!found || !wanted(found.collection)) continue;
      const text = built.get(`${found.collection.name}/${found.slug}`);
      out.push({ path, sha, of: found.collection, slug: found.slug, built: text, text: text !== undefined && await shaOf(text) === sha ? text : null });
    }
    const newer = out.filter(e => e.text === null), texts = await repository.texts(newer.map(({ path }) => ({ path })));
    // A rename writes these back, so one that isn't exactly the version listed is fetched by itself.
    for (const [i, e] of newer.entries()) {
      if (texts[i] !== null && await blobSha(texts[i]) === e.sha) { e.text = texts[i]; continue; }
      e.text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await repository.bytes(e.path));
      e.damaged = await blobSha(e.text) !== e.sha;   // not UTF-8. It can be listed, but writing it back would lose letters.
    }
    return out;
  }

  /** The drafts waiting, each with its text: [{ collection, slug, pr, of, path, text }]. All in a call or two, however many. */
  async function waiting() {
    const known = (await repository.drafts()).map(d => { const of = site.collection(d.collection); return { ...d, of, path: of && site.pathOf(of, d.slug) }; }).filter(d => d.path);
    const texts = await repository.texts(known); return known.map((d, i) => ({ ...d, text: texts[i] }));
  }

  /** For the page that combines two tags: the others to choose from, those that look the same first, what uses this one, and how much it says. */
  async function combining(me, name, slug) {
    const at = locate(name, slug), all = (await list(me)).filter(e => e.collection === name && !e.trashed), self = all.find(e => e.slug === slug), called = e => String(e.values.title ?? e.values.name ?? e.slug);
    if (!self) throw new Refused('There\'s no such entry.', 404);
    const like = new Set((alike(all, called).find(g => g.includes(self)) ?? []).map(e => e.slug)), whom = e => JSON.stringify([e.visibility, [...e.groups ?? []].sort()]);
    const choices = all.filter(e => e !== self && e.onSite === 'published' && e.mayEdit && !e.draft && whom(e) === whom(self)).map(e => ({ slug: e.slug, title: called(e), like: like.has(e.slug) })).sort((a, b) => b.like - a.like || a.title.localeCompare(b.title));
    return { ...(await renaming(me, name, slug, 'it can\'t be combined')), title: called(self), choices, words: at.of.kind === 'data' ? 0 : countWords(splitFrontMatter(self.text).body) };
  }

  /**
   * What names this entry in a relation, and so has to change along with its address: `uses`. `problem` says why it can't:
   * one this person may not change, one that can't be read, or a draft that would be left naming the old address.
   */
  async function usesOf(me, of, slug, so = 'its address can\'t change') {
    const uses = [], stuck = new Set(), self = e => e.of === of && e.slug === slug, titled = e => { const { values } = readEntry(e.of, e.text); return String(values.title ?? values.name ?? e.slug); };
    const count = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
    let unread = 0, closed = 0;
    for (const e of (await current(c => relations(c, of).length > 0)).filter(e => !self(e))) {
      const entry = readEntry(e.of, e.text);
      if (relations(e.of, of).some(f => entry.unreadable.includes(f)) && e.text.includes(slug)) { unread++; continue; }
      if (!Object.keys(swapped(e.of, e.text, of, slug, '')).length) continue;
      if (e.damaged) unread++; else if (!mayEdit(me, { site, collection: e.of, slug: e.slug, entry })) closed++; else uses.push({ ...e, title: titled(e) });
    }
    const drafts = (await waiting()).filter(d => d.text !== null && !self(d) && (uses.some(u => u.path === d.path) || Object.keys(swapped(d.of, d.text, of, slug, '')).length));
    const published = await repository.texts(drafts.map(({ path }) => ({ path })));
    for (const [i, e] of drafts.entries()) {
      stuck.add(versions(e, { published: published[i], draft: true, text: e.text }).every(v => mayOpen(me, v)) ? `"${titled(e)}"` : 'one you can\'t open');
    }
    const problem = closed ? `${count(closed, 'An entry that uses this isn\'t', 'entries that use this aren\'t')} yours to change, so ${so}. Ask an editor.`
      : unread ? `${count(unread, 'An entry names', 'entries name')} this in a way that can't be changed here. Change ${unread === 1 ? 'it' : 'them'} on GitHub first.`
      : stuck.size ? `A draft is waiting that uses this, or changes something that does: ${[...stuck].join(', ')}. Publish or discard ${stuck.size === 1 ? 'it' : 'them'} first.` : null;
    return { uses, problem };
  }
  /** What changing an entry's address, or combining it, would change besides: { others: titles, problem }. For someone who may do it. */
  async function renaming(me, name, slug, so) {
    const at = locate(name, slug); await open(me, name, slug);
    const { uses, problem } = await usesOf(me, at.of, slug, so);
    return { others: uses.map(u => ({ collection: u.of.name, slug: u.slug, title: u.title })), problem };
  }

  /**
   * One change to several entries, published at once: unpublish, republish, trash, untrash, tag, or untag. Each is asked
   * about on its own, so some may be refused and the rest still done. One with a draft waiting is left alone: this never
   * publishes words nobody was shown.
   * @param {{ action: string, tag?: string, picks: { slug: string, sha: string }[] }} o
   */
  async function several(me, name, { action, tag, picks }) {
    const of = site.collection(name), done = [], not = [], tagging = action === 'tag' || action === 'untag';
    if (!of) throw new Refused('There\'s no such collection.', 404);
    if (!['unpublish', 'republish', 'trash', 'untrash', 'tag', 'untag'].includes(action)) throw new Refused('Choose what to do with them.');
    if (!picks.length) throw new Refused('Tick at least one first.');
    if (picks.length > MAX_AT_ONCE) throw new Refused(`Change up to ${MAX_AT_ONCE} at a time.`);
    if (tagging) {
      if (!of.tagged) throw new Refused(`${of.label} don't have tags.`);
      if (!tag) throw new Refused('Choose a tag.');
      if (action === 'tag' && !(await list(me)).some(e => site.collection(e.collection).part === 'tags' && e.slug === tag && e.onSite === 'published')) throw new Refused('There\'s no such tag on the site.');
    }
    for (const { slug, sha } of picks) {
      let title = slug;
      try {
        const at = locate(name, slug), seen = await open(me, name, slug), { values, unreadable } = readEntry(of, seen.text);
        title = String(values.title ?? values.name ?? slug);
        if (seen.draft) throw new Refused('it has a draft waiting. Publish or discard that first.');
        if (!tagging) {
          if (!seen.actions.includes(action)) throw new Refused(seen.actions.length ? 'that doesn\'t apply to it as it is now.' : 'you can\'t publish changes to it.');
          await act(me, name, slug, { action, sha });
        } else {
          if (!seen.actions.includes('trash')) throw new Refused(seen.trashed ? 'it\'s in the trash.' : 'you can\'t publish changes to it.');
          if (sha !== seen.sha) throw new SaveConflict();
          if (unreadable.includes(of.tagged)) throw new Refused('its tags are written in a way that can\'t be changed here.');
          const old = [].concat(values[of.tagged] ?? []).map(String), next = action === 'tag' ? [...new Set([...old, tag])] : old.filter(t => t !== tag);
          if (next.length === old.length) throw new Refused(action === 'tag' ? 'it has that tag already.' : 'it doesn\'t have that tag.');
          await publishWith(me, at, seen, { [of.tagged]: next.length ? next : undefined });
          await noted(me, action, name, slug, tag);
        }
        done.push(title);
      } catch (e) {
        const known = e instanceof Refused || e instanceof SaveConflict || e instanceof PublishRefused; if (!known) console.error('cms.inator: one of several couldn\'t be changed:', action, e?.message);
        not.push({ title, why: !known ? 'something went wrong, so it may or may not have been changed. Open it to see.' : e instanceof SaveConflict ? 'someone changed it since you opened this page. Look again first.' : e.message });
      }
    }
    const called = tagging && (await list(me)).find(e => site.collection(e.collection).part === 'tags' && e.slug === tag), name_ = called ? String(called.values.title ?? called.values.name ?? tag) : tag;
    return { did: { unpublish: 'Taken off the site', republish: 'Put back on the site', trash: 'Moved to the trash', untrash: 'Taken out of the trash', tag: `“${name_}” added`, untag: `“${name_}” removed` }[action], done, not };
  }

  /** The few fields a list can change in one go, of something on the site that this person may publish: { entry, title, fields }. */
  async function quick(me, name, slug) {
    const at = locate(name, slug), entry = await open(me, name, slug), { values, unreadable } = readEntry(at.of, entry.text);
    if (!['unpublish', 'republish'].some(a => entry.actions.includes(a))) throw new Refused(entry.draft ? 'It has a draft waiting. Publish or discard that first.' : 'You can\'t publish changes to this.', 409);
    const lead = at.of.fields.find(f => ['title', 'name'].includes(f.name)), kind = at.of.tagged && at.of.fields.find(f => f.name === at.of.tagged), fields = [];
    if (lead && !unreadable.includes(lead.name)) fields.push({ name: lead.name, label: lead.label ?? 'Title', value: values[lead.name] });
    if (at.of.fields.some(f => f.name === at.of.dates) && !unreadable.includes(at.of.dates)) fields.push({ name: at.of.dates, label: at.of.fields.find(f => f.name === at.of.dates).label ?? 'Date', value: values[at.of.dates], date: true });
    if (kind?.collection && !unreadable.includes(kind.name)) fields.push({ name: kind.name, label: kind.label ?? 'Tags', value: values[kind.name], choices: (await list(me)).filter(e => e.collection === kind.collection && !e.trashed).map(e => ({ slug: e.slug, title: String(e.values.title ?? e.values.name ?? e.slug) })).sort((a, b) => byWords(a.title, b.title)) });
    return { entry, title: String(values[lead?.name] ?? slug), fields };
  }
  /** Change them and publish. `sent`: { sha, get, getAll }. Tags this person wasn't offered stay as they are. */
  async function quickly(me, name, slug, sent) {
    const at = locate(name, slug), { entry, fields } = await quick(me, name, slug), changes = {};
    if (String(sent.get('sha')) !== entry.sha) throw new SaveConflict();
    for (const f of fields) {
      const old = [].concat(f.value ?? []).map(String);
      if (f.choices) { const offered = new Set(f.choices.map(c => c.slug)), picked = sent.getAll(f.name).map(String).filter(t => offered.has(t)), next = [...old.filter(t => !offered.has(t) || picked.includes(t)), ...picked.filter(t => !old.includes(t))]; if (next.join('\n') !== old.join('\n')) changes[f.name] = next.length ? next : undefined; continue; }
      const v = String(sent.get(f.name) ?? '').trim(); if (!v) throw new Refused(`${f.label} can't be empty.`);
      if (f.date && v !== old[0] && !isDay(v)) throw new Refused(`${f.label} has to be a day, such as 2027-01-31.`);
      if (v !== (old[0] ?? '')) changes[f.name] = v;
    }
    if (!Object.keys(changes).length) return;
    try { await publishWith(me, at, entry, changes); } catch (e) { if (e instanceof PublishRefused) throw new Refused(e.message, 409); throw e; }
    await noted(me, 'publish', name, slug);
  }
  const isDay = v => /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

  /** What names or links to an entry, of what this person may open: [{ collection, slug, title, how }]. Asked before it's taken off the site. */
  async function uses(me, name, slug) {
    const at = locate(name, slug), all = (await list(me)).filter(e => !e.trashed && !(e.collection === name && e.slug === slug)), self = await open(me, name, slug), to = at.of.address?.replaceAll('{slug}', slug), out = [];
    const links = to && new RegExp(`(?<![\\w/-])(?:[\\w.-]*)?${to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\/$/, '')}(?![\\w-])`);
    for (const e of all) {
      const c = site.collection(e.collection), how = c.fields.filter(f => f.widget === 'relation' && f.collection === name && [].concat(e.values[f.name] ?? []).map(String).includes(slug)).map(f => f.label ?? f.name);
      if (links && links.test(e.text)) how.push(c.part === 'settings' ? 'In the menu or settings' : 'A link in it');
      if (how.length) out.push({ collection: e.collection, slug: e.slug, title: String(e.values.title ?? e.values.name ?? (c.part === 'settings' ? c.label : e.slug)), how, onSite: e.onSite === 'published' });
    }
    return { uses: out.sort((a, b) => byWords(a.title, b.title)), sha: self.sha };
  }

  /** This person's own page: { title, address, edit }, or null. */
  async function byline(me) {
    const c = site.people && site.collection(site.people); if (!c || !me.person.entry || !site.pathOf(c, me.person.entry)) return null;
    try {
      const e = await open(me, c.name, me.person.entry), v = fieldsOf(c, e.text);
      return { title: String(v.title ?? v.name ?? e.slug), address: e.address, edit: e.mayEdit && me.may.includes('open-drafts') ? `/cms/edit/${c.name}/${e.slug}` : null };
    } catch (e) { if (e instanceof Refused) return null; throw e; }
  }

  /** The people's pages an account can be linked to: [{ slug, title }], or null if this site has none. For someone who manages people. */
  async function bylines(me) {
    const c = site.people && site.collection(site.people); if (!c || !me.may.includes('manage-people')) return null;
    return (await current(x => x === c)).map(e => ({ e, entry: readEntry(c, e.text) })).filter(({ entry }) => !inTrash(entry)).map(({ e, entry }) => ({ slug: e.slug, title: String(entry.values.title ?? entry.values.name ?? e.slug) })).sort((a, b) => byWords(a.title, b.title));
  }
  /** Make and publish a page with just this name on it, for a new writer's account. Gives its short name. */
  async function newByline(me, name) {
    const c = site.people && site.collection(site.people), called = c?.fields.find(f => ['name', 'title'].includes(f.name))?.name;
    if (!called || !me.may.includes('manage-people') || !me.may.includes('publish') || !mayStart(me, c)) throw new Refused('You can\'t make pages for people here. Ask someone who can publish.', 403);
    const base = flat(name).replace(/['.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, ''); if (!base) throw new Refused('Their name has no letters an address can use. Make their page yourself, then choose it here.');
    const there = new Set([...(await current(x => x === c)).map(e => e.slug.toLowerCase()), ...(await repository.drafts()).filter(d => d.collection === c.name).map(d => d.slug.toLowerCase())]);
    let slug = base; for (let n = 2; there.has(slug) || !site.pathOf(c, slug); n++) { if (n > 50) throw new Refused('There\'s no free address like that. Make their page yourself, then choose it here.'); slug = `${base}-${n}`; }
    const text = withFields(c, c.kind === 'data' ? '' : '---\n---\n', { [called]: String(name).trim() }), { sha } = await save(me, c.name, slug, { text, sha: null });
    await act(me, c.name, slug, { action: 'publish', sha });
    return slug;
  }

  /** An entry that was deleted on GitHub, judged by its last text, or null. Only for people who look after others' entries. */
  function lost(me, of, slug, went) {
    if (!me.may.includes('edit-others') || !went || went.movedTo || went.text === null) return null;
    const entry = readEntry(of, went.text), v = { site, collection: of, slug, entry };
    return mayOpen(me, v) ? { collection: of.name, slug, title: String(entry.values.title ?? entry.values.name ?? slug), by: went.by, at: went.at, mayEdit: mayEdit(me, v) } : null;
  }
  /** An entry as it is now, or else as it was when it was deleted. */
  async function past(me, name, slug) {
    try { return await open(me, name, slug); }
    catch (e) {
      const at = locate(name, slug); if (e.status !== 404 || !me.may.includes('edit-others') || (await repository.load(at)).text !== null) throw e;
      const was = lost(me, at.of, slug, (await repository.gone([at.path]))[0]); if (!was) throw e;
      return { sha: null, draft: false, mayEdit: was.mayEdit, deleted: { by: was.by, at: was.at } };
    }
  }
  /**
   * What was in this collection and has been deleted on GitHub: [{ collection, slug, title, by, at }], newest first. It
   * looks back through the last 50 changes to the collection. An older one can still be opened by its address.
   */
  async function deleted(me, name) {
    const of = site.collection(name); if (!of || !me.may.includes('edit-others')) return [];
    const [paths, drafts] = await Promise.all([repository.removed(of.folder), repository.drafts()]);
    const slugs = paths.map(p => site.entryAt(p)).filter(e => e?.collection === of && !drafts.some(d => d.collection === name && d.slug === e.slug)).map(e => e.slug);
    const went = await repository.gone(slugs.map(s => site.pathOf(of, s)));
    return slugs.map((s, i) => lost(me, of, s, went[i])).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }

  /**
   * The entry's text as it is now, and whose saves its words came in with: { versions: [{ by, at }], paragraphs, all }.
   * Nothing from an older version is in it, only who saved it and when, which history() gives too.
   */
  async function credit(me, name, slug) {
    const at = locate(name, slug), now = await open(me, name, slug);
    if (at.of.kind === 'data') throw new Refused('This kind of entry has only fields, so there\'s no text to mark.', 409);
    const found = await savesOf(me, at, true), saves = found.saves.reverse(), texts = found.texts.reverse(), body = t => (t === null ? '' : splitFrontMatter(t).body);
    if (texts.at(-1) !== now.text) { saves.push({ by: 'Unknown', at: null }); texts.push(now.text); }   // saved while we looked, say
    const bodies = texts.map(body), decisions = await activity?.decisions({ collection: name, slug }) ?? [];
    const revisions = await Promise.all(texts.map(t => t !== null && blobSha(t))), places = await activity?.arrivals(revisions) ?? [];
    return { versions: saves.map(({ by, at }) => ({ by, at })), all: saves.length < 100,
      ...acceptText(markArrivals(creditText(bodies), bodies, places), { decisions, bodies, revisions, times: saves.map(v => Date.parse(v.at)) }) };
  }

  /**
   * An entry's saves, newest first, with their texts when they had to be read. An address may have belonged to another entry, deleted or moved
   * away since. What that one said is for people who may edit others' work, so for anyone else it stops where the file wasn't there.
   */
  async function savesOf(me, at, read = false) {
    const saves = await repository.history(at), all = me.may.includes('edit-others'), texts = all && !read ? null : await repository.texts(saves.map(v => ({ path: v.path, ref: v.id })));
    const gone = all ? -1 : texts.indexOf(null), end = gone < 0 ? saves.length : gone;
    return { saves: saves.slice(0, end), texts: texts?.slice(0, end) };
  }

  /** An entry's versions, for someone who may open it as it is now. */
  async function history(me, name, slug) {
    const now = await past(me, name, slug), { saves } = await savesOf(me, locate(name, slug));
    return { sha: now.sha, mayEdit: now.mayEdit, draft: now.draft, deleted: now.deleted ?? null, versions: saves.map(({ path, ...v }) => v) };
  }

  /** One version's text; the latest, if `id` is null. It has to be this entry's, and an older version's own limits still hold. */
  async function version(me, name, slug, id) {
    const at = locate(name, slug); await past(me, name, slug);
    const { path, ...found } = (await savesOf(me, at)).saves.find(v => id === null || v.id === id) ?? {};
    if (!path) throw new Refused('There\'s no such version.', 404);
    const text = await repository.version({ path }, found.id);
    if (text !== null && !mayOpen(me, { site, collection: at.of, slug, entry: readEntry(at.of, text) })) throw new Refused('This version was only for a group you\'re not in.', 403);
    return { ...found, text };
  }

  /** The entry a person's own versions belong to, if they may still change it. Whoever can't has no use for them, and may have lost sight of what's in it. */
  async function ownVersions(me, name, slug) {
    if (!kept) throw new Refused('Versions aren\'t kept here.', 404);
    const { seen } = await look(me, name, slug); if (!seen.mayEdit) throw new Refused('You can\'t change this entry now, so its versions are closed to you.', 403);
    const at = locate(name, slug); if (at.of.kind === 'data') throw new Refused('This has no text to keep versions of.', 404);
    return { at, front: splitFrontMatter(seen.text).frontMatter };
  }
  /** One of a person's own versions. As with a saved one, what it says may be for a group they've left since. */
  async function ownVersion(me, name, slug, id) {
    const { at } = await ownVersions(me, name, slug), { front, ...v } = await kept.read(me.person.id, at, id);
    if (!mayOpen(me, { site, collection: at.of, slug, entry: readEntry(at.of, joinFrontMatter({ frontMatter: front, body: v.text })) })) throw new Refused('This version has a part for a group you\'re not in, or there\'s no telling who it\'s for.', 403);
    return v;
  }
  const ownList = async (me, name, slug, asked) => kept.list(me.person.id, (await ownVersions(me, name, slug)).at, asked);
  async function ownAdd(me, name, slug, sent) {
    if (typeof sent.text === 'string' && new TextEncoder().encode(sent.text).length > MAX_BYTES) throw Object.assign(new Refused('It\'s too long to keep (over 1 MB).', 413), { code: 'full' });
    const { at, front } = await ownVersions(me, name, slug); return kept.add(me.person.id, at, sent, front);
  }
  /** Name one, or delete it for good. */
  async function ownChange(me, name, slug, id, sent) {
    const { at } = await ownVersions(me, name, slug);
    if (sent.remove === true) { await kept.remove(me.person.id, at, id); return {}; }
    if (typeof sent.name !== 'string') throw new Refused('Send a name, or say it\'s to be deleted.');
    return kept.rename(me.person.id, at, id, sent.name);
  }

  /** Who an entry's page could be exported for, as { id, label }: the ones who read the least first. `chosen`: which version, or null for the latest. */
  async function exporting(me, name, slug, chosen = null) {
    const { of } = locate(name, slug); if (!render || !of.address || of.kind === 'data') throw new Refused('This has no text of its own to export.', 404);
    const { versions } = await history(me, name, slug), v = versions.find(x => x.id === chosen) ?? versions[0], { text } = await version(me, name, slug, v?.id ?? null);
    if (text === null) throw new Refused('The entry wasn\'t there in that version.', 409);
    const entry = readEntry(of, text), told = versionsOf(groups, of, slug, entry);
    return { of, slug, title: String(entry.values.title ?? slug), versions: versions.slice(0, 100), chosen: v.id, error: told.problem && `This version can't be exported: ${told.problem}.`, readers: told.versions.map(x => ({ id: x.gate?.id ?? '', label: x.gate?.label ?? 'Everyone' })) };
  }
  /**
   * One version of an entry, as some readers get it, in one file: { name, body }. It has only what those readers may read, and
   * says which version it is and for whom. `as` must be one of exporting()'s readers: nothing stands in for one that isn't.
   */
  async function exported(me, name, slug, { id = null, as = '' } = {}) {
    const at = locate(name, slug); if (!render || !at.of.address || at.of.kind === 'data') throw new Refused('This has no text of its own to export.', 404);
    const saved = await version(me, name, slug, id); if (saved.text === null) throw new Refused('The entry wasn\'t there in that version.', 409);
    const entry = readEntry(at.of, saved.text), { versions, problem } = versionsOf(groups, at.of, slug, entry); if (problem) throw new Refused(`This version can't be exported: ${problem}.`); const knot = knotIn({ collection: at.of, entry }); if (knot) throw new Refused(`This version can't be exported: its text ${knot}.`);
    const mine = versions.find(v => (v.gate?.id ?? '') === as); if (!mine) throw new Refused('This version has no page for those readers. Choose again.');
    const all = await onSite(), rest = all.filter(e => !(e.collection === at.of && e.slug === slug)), others = rest.filter(e => (visibilityOf(e.entry).kind !== 'groups' || mayOpen(me, { site, ...e }))), pictures = picturesOf(saved.text), mark = `/cms-copy-${crypto.randomUUID()}/`, marked = new RegExp(` src="${mark}(\\d+)"`, 'g');
    const built = buildSite({ site, groups, entries: [...others, { collection: at.of, slug, entry }], render, works, cite, now: clock(), origin, lazy: true, unnamed: hiddenPeople(rest), preview: { collection: name, slug, back: '', pictureAt: p => (pictures.includes(p) ? `${mark}${pictures.indexOf(p)}` : null) } });
    const page = built.alone(mine.address), used = [...new Set([...String(page.body).matchAll(marked)].map(m => Number(m[1])))];
    if (used.length > MAX_COPY_PICTURES) throw new Refused(`It has more than ${MAX_COPY_PICTURES} pictures, too many for one file.`);
    const data = new Map(); let size = 0;
    for (const n of used) {
      const bytes = await repository.bytesIn(stored(pictures[n]), saved.id), kind = bytes && kindOf(bytes); size += bytes?.length ?? 0;
      if (size > MAX_COPY_BYTES) throw new Refused('Its pictures are too big together for one file (over 15 MB).');
      data.set(n, kind ? `data:${TYPES[kind]};base64,${toBase64(bytes)}` : '');
    }
    // Since then, it may have been kept for fewer readers. Whoever gets the copy should know.
    const now = await past(me, name, slug), then = now.text ? readEntry(at.of, now.text) : null, are = then ? versionsOf(groups, at.of, slug, then).versions : [], today = are[0]?.gate, sees = are.find(v => (v.gate?.id ?? '') === as)?.sees ?? (() => false);
    const closed = then && now.text !== saved.text && passagesOf(then).passages.some(p => !sees(p.groups) && hasWordsOf(textFor(entry.body, mine.sees), p.text));
    const isNow = today && today.id !== mine.gate?.id ? `Now only for ${today.label}, though this version wasn't.` : closed ? 'Some of this is now only for some readers, though it wasn\'t in this version.' : null;
    const site_ = (await index()).find(e => e.collection === 'settings' && e.slug === 'site'), siteName = String((site_ && readEntry(site.collection('settings'), site_.text).values.title) ?? site.repository.repo);
    const body = copyFile({ ...page, body: trusted(String(page.body).replace(marked, (_, n) => ` src="${data.get(Number(n))}"`)), from: { site: siteName, address: saved.where !== 'draft' && now.address && !now.draft ? origin + now.address : null, id: saved.id.slice(0, 12), at: saved.at, now: clock(),
      state: saved.where === 'draft' ? 'This version is a draft, and isn\'t on the site.' : '', readers: `It has what ${mine.gate ? `${mine.gate.label} can` : 'everyone can'} read.`, only: [mine.gate && `Only for ${mine.gate.label}. Please don't pass it on.`, isNow].filter(Boolean).join(' ') || null } });
    // A copy of what anyone can read on the site today isn't noted. Any other is.
    const live = all.find(e => e.collection === at.of && e.slug === slug && standing(e.entry, clock()) === 'published'), open_ = live && versionsOf(groups, at.of, slug, live.entry).versions[0];
    const shut = !live ? 'not on the site' : !open_ || open_.gate || passagesOf(live.entry).passages.some(p => !open_.sees(p.groups) && hasWordsOf(textFor(entry.body, mine.sees), p.text)) ? 'an earlier version, open to more people than now' : '';
    const why = [saved.where === 'draft' ? 'a draft' : mine.gate && live ? '' : shut, mine.gate && `as read by ${mine.gate.label}`].filter(Boolean).join(', '); if (why) await noted(me, 'download', name, slug, why);
    return { name: `${slug}-${saved.id.slice(0, 7)}${mine.gate ? `-${mine.gate.id}` : ''}.html`, body };
  }

  async function save(me, name, slug, { text, sha, restore, pictures = [], arrived = [], used = [], joins = null }, { ours = false } = {}) {
    const at = locate(name, slug), back = [];
    if (restore !== undefined) {
      if (text !== undefined || typeof restore !== 'string') throw new Refused('Send either a text or a version to restore.');
      ({ text } = await version(me, name, slug, restore));
      if (text === null) throw new Refused('The entry wasn\'t there in that version.');
      // Its pictures may have been deleted since. The version has them still.
      const lost = picturesOf(text), there = lost.length ? new Set((await repository.files(site.media.folder)).map(f => f.path)) : null;
      for (const p of lost.map(stored).filter(p => !there.has(p))) { const bytes = await repository.bytesIn(p, restore); if (bytes) back.push({ path: p, bytes }); }
    }
    if (typeof text !== 'string' || !(sha === null || typeof sha === 'string')) throw new Refused('Send the entry\'s text and the sha it was opened with.');
    if (joins !== null && (restore !== undefined || typeof joins !== 'string' || !/^[0-9a-f]{40}$/.test(joins))) throw new Refused('That can\'t be brought together.');
    if (new TextEncoder().encode(text).length > MAX_BYTES) throw new Refused('That\'s too long to save (over 1 MB).', 413);
    if (text.includes('\0')) throw new Refused('That text can\'t be saved: it contains binary characters.');
    if (!me.may.includes('open-drafts')) throw new Refused('Your account can\'t save drafts yet.', 403);
    if (!me.person.name) throw new Refused('Add your name on your account page first, so your edits carry it.', 403);

    const now = await repository.load(at), before = versions(at, now), kept = restore !== undefined && now.published !== null && before[0].entry.values.formerly;
    if (kept) text = withFields(at.of, text, { formerly: [].concat(kept).map(String) });   // old addresses keep working, whatever version comes back
    const after = { site, collection: at.of, slug, entry: readEntry(at.of, text) };
    if (before.length && !before.every(v => mayOpen(me, v))) throw new Refused('There\'s no such entry.', 404);
    if (before.length && !before.every(v => mayEdit(me, v))) throw new Refused('You can\'t edit this entry. Ask one of its authors or a curator.', 403);
    if (!before.length) {
      if (restore === undefined && !NEW_NAME.test(slug)) throw new Refused('An address has small letters, numbers, and single hyphens.');
      if (!at.of.create && restore === undefined) throw new Refused(`New entries can't be added to ${at.of.label}.`, 403);
      if (reserved(at.of, slug)) throw taken(slug);
      if ((await current(c => c === at.of)).some(x => x.slug !== slug && x.slug.toLowerCase() === slug.toLowerCase())) throw new Refused('Another entry has that address, in other capitals. Choose another.', 409);
      if (restore === undefined && !mayStart(me, at.of) && !(site.people === at.of.name && me.person.entry === slug)) throw new Refused(`You can't add new entries to ${at.of.label}. Ask an editor.`, 403);
      if (!mayEdit(me, after)) throw new Refused('Add yourself to the authors, so you can go on editing this. If you can\'t find yourself there, ask an admin to link your account to your page.', 403);
    }
    if (!ours && now.published !== null && inTrash(before[0].entry)) throw new Refused('This is in the trash. Take it out first.', 409);
    if (!ours && inTrash(after.entry)) throw new Refused(restore !== undefined ? 'It was in the trash in that version. Choose another.' : 'Use "Move to trash" for that.');
    if (restore !== undefined && text === now.text) throw new Refused('That version is the same as the current one.');
    const v = visibilityOf(after.entry);
    if (v.problem) throw new Refused(`"visibility" ${v.problem}.`);
    const unknown = v.groups.filter(g => !groups.get(g));
    if (unknown.length) throw new Refused(`"visibility" names a group that doesn't exist: ${unknown.join(', ')}.`);
    // Nor is anything saved that has nowhere safe to go, or a part for some readers that can't be told apart. The whole site would wait for it to be put right.
    const split = versionsOf(groups, at.of, slug, after.entry).problem;
    if (split) throw new Refused(`This can't be saved yet: ${split}.`);
    const knot = knotIn(after); if (knot) throw new Refused(`This can't be saved yet: its text ${knot}.`);
    if (at.of.name === 'settings' && after.entry.values.menu !== undefined) {
      const bad = [].concat(after.entry.values.menu ?? []).find(x => !menuItem(x));
      if (bad !== undefined) throw new Refused(`The menu can't use "${bad}". Give an address on this site, such as /tags/, or words and a web address: Shop | https://shop.example/`);
    }
    if (at.of.folder === site.groupsFolder) {
      stillManages(me, () => groups.definitions, slug, text);
    }
    const added = await take(text, pictures); text = added.text;
    if (restore === undefined) await mayUse(me, picturesOf(text).filter(p => !added.files.some(f => f.address === p) && !before.some(v => v.pictures.includes(p))));
    const saved = await repository.save({ ...at, text, joins, media: site.media?.folder, pictures: [...added.files, ...back], sha, message: `${restore ? 'Restore' : now.text === null ? 'Add' : 'Edit'} ${at.of.one.toLowerCase()} "${slug}"`, trailer: restore ? `Restored-from: ${restore}` : '',
      author: { name: me.person.name, email: authorEmail(me.person.id) }, body: `Saved on the site by ${me.person.name.replace(/[@#<>[\]()*_`]/g, '')}.` }).catch(e => { throw e instanceof PublishRefused ? new Refused(e.message, 409) : e; });
    if (restore === undefined && Array.isArray(arrived)) {
      const lasting = arrived.map(a => (typeof a?.text === 'string' ? { ...a, text: Object.entries(added.renamed).reduce((t, [from, to]) => t.replaceAll(from, to), a.text) } : a));
      await activity?.arrived(saved.sha, placeArrivals(lasting, splitFrontMatter(text).body, now.text ?? ''));
    }
    if (now.text === null && restore === undefined) await suggestions?.ended(at).catch(e => console.error('cms.inator: this was saved, but suggestions about what was here before weren\'t put away:', e?.message));
    if (restore === undefined && Array.isArray(used) && used.length) await suggestions?.used(at, { ids: used.slice(0, 100), by: me.person.id, revision: saved.sha }).catch(e => console.error('cms.inator: this was saved, but a suggestion wasn\'t marked as used:', e?.message));
    if (saved.created) await notes?.close(at).catch(e => console.error('cms.inator: this was saved, but the last draft\'s notes weren\'t put away:', e?.message));   // they were about the last draft, wherever it ended
    if (saved.created && !ours) await noted(me, 'start', at.collection, slug);
    return { sha: saved.sha, pr: saved.pr, created: saved.created, ...(added.files.length && { text, renamed: added.renamed }), actions: (await open(me, name, slug).catch(() => null))?.actions ?? [] };
  }
  /**
   * Pictures sent with a save: [{ path, data }], `path` being what the text calls each one for now, and `data` base64.
   * Each is checked, cleaned, and given its lasting name, in the text too. One the text doesn't use is left out.
   */
  async function take(text, sent) {
    if (!Array.isArray(sent) || !sent.every(p => typeof p?.path === 'string' && typeof p.data === 'string')) throw new Refused('Send each picture\'s path and its data.');
    const used = picturesOf(text), files = [], renamed = {};
    sent = sent.filter(p => used.includes(p.path));
    if (sent.length > MAX_PICTURES) throw new Refused(`Save ${MAX_PICTURES} new pictures at a time.`, 413);
    for (const { path, data } of sent) {
      let bytes; try { bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); } catch { throw new Refused('A picture didn\'t arrive whole. Try again.'); }
      try {
        const clean = cleanPicture(bytes), name = await pictureName(path, clean);
        renamed[path] = `${site.media.address}/${name}`;
        files.push({ path: `${site.media.folder}/${name}`, address: renamed[path], bytes: clean.bytes });
      } catch (e) { if (e instanceof BadPicture) throw new Refused(`${path.replace(/^.*\//, '')}: ${e.message}`); throw e; }
    }
    return { files, renamed, text: files.length ? text.replace(pictureLinks(site.media.address), p => (Object.hasOwn(renamed, plainAddress(p)) ? renamed[plainAddress(p)] : p)) : text };
  }

  /** Refuse pictures this person can't see in the library: missing ones, and ones only in entries closed to them. */
  async function mayUse(me, paths) {
    if (!paths.length) return;
    const known = (await media(me)).map(p => p.address), bad = paths.find(p => !known.includes(p));
    if (bad) throw new Refused(`The picture ${bad.replace(/^.*\//, '')} isn't in the library. Upload it again, or take it out of the text.`);
  }

  /**
   * The site's pictures, with where each is used and what's said about it there. One used only in entries this person
   * can't open isn't mentioned. One used nowhere is for people who may edit others' work.
   */
  async function media(me, work = null) {
    if (!site.media) return [];
    const { folder, address } = site.media, [stored, published, drafts] = await Promise.all([repository.files(folder), current(), work ?? waiting()]), all = new Map();
    const at = p => { if (!all.has(p)) all.set(p, { address: p, size: null, draft: true, uses: [], closed: 0 }); return all.get(p); };
    for (const f of stored) Object.assign(at(address + f.path.slice(folder.length)), { size: f.size, draft: false });
    const use = (name, slug, texts) => {
      const collection = site.collection(name); if (!collection || !site.pathOf(collection, slug)) return;
      const found = texts.map(text => ({ site, collection, slug, text, entry: readEntry(collection, text) })), open_ = found.every(v => mayOpen(me, v)), last = found.at(-1);
      for (const p of new Set(found.flatMap(v => picturesOf(v.text)))) {
        if (!open_) { at(p).closed++; continue; }
        const said = figuresIn(last.entry.body ?? '').filter(f => f.src === p).map(f => ({ alt: f.alt ?? '', caption: f.caption ?? '', credit: f.credit ?? '', licence: f.licence ?? '', source: f.source ?? '' }));
        at(p).uses.push({ collection: name, slug, title: String(last.entry.values.title ?? last.entry.values.name ?? slug), figure: said[0] ?? null, figures: said });
      }
    };
    const texts = new Map(published.map(e => [`${e.of.name}/${e.slug}`, { collection: e.of.name, slug: e.slug, texts: [e.text] }]));
    for (const d of drafts) {
      const key = `${d.collection}/${d.slug}`; if (d.text !== null) texts.set(key, { ...d, texts: [...(texts.get(key)?.texts ?? []), d.text] });
    }
    for (const e of texts.values()) use(e.collection, e.slug, e.texts);
    return [...all.values()].filter(p => p.uses.length || (!p.closed && !p.draft && me.may.includes('edit-others'))).map(({ closed, ...p }) => {
      const name = p.address.slice(address.length + 1), u = p.uses[0];
      return { ...p, name, label: name.replace(/(-\d+x\d+-[0-9a-f]{16})?\.[^.]*$/, '').replace(/[-_]+/g, ' '), dimensions: sizeIn(name), url: `/cms/media/${u ? `${u.collection}/${encodeURIComponent(u.slug)}` : '-/-'}/${name}` };
    }).sort((a, b) => a.label.localeCompare(b.label));
  }

  /**
   * One picture, and what can be done about its words: { ...as media() has it, words, mixed, places: [{ collection, slug, title, sha }], waiting, others }.
   * `places` are entries where this person can change what's said of it now. `waiting` have a draft in the way. `others` are for someone else to change.
   */
  async function pictured(me, name) {
    const p = (await media(me)).find(p => p.name === name); if (!p) throw new Refused('There\'s no such picture.', 404);
    const said = p.uses.filter(u => u.figure), id = u => `${u.collection}/${u.slug}`, only = new Set(said.map(id));
    const { entries, waiting } = only.size && me.may.includes('publish') ? await sweep(me, saying(p.address, {}), only) : { entries: [], waiting: [] };
    const can = new Map(entries.map(e => [id(e), e.sha])), held = new Set(waiting.map(id));
    const places = said.filter(u => can.has(id(u))).map(u => ({ ...u, sha: can.get(id(u)) })), all = places.flatMap(u => u.figures);
    // Only what every one of these says already. Filled in from one of them, it would go to the others with whatever was typed, and one of them may be for fewer readers.
    return { ...p, words: Object.fromEntries(LASTING.filter(k => all.length && all.every(f => f[k] === all[0][k])).map(k => [k, all[0][k]])), mixed: LASTING.filter(k => all.some(f => f[k] !== all[0][k])), places, waiting: said.filter(u => held.has(id(u))), others: said.filter(u => !can.has(id(u)) && !held.has(id(u))), bare: p.uses.filter(u => !u.figure) };
  }
  // An entry that shows the picture and says all this already still counts as found, so that ticking it isn't a mistake.
  const saying = (address, words) => (of, { body }) => {
    const r = sayOf(body, address, words, codeIn(body));
    if (r.left) throw new Refused('Those words can\'t be written in a figure. Look for a stray { } or $.');
    return r.shown ? { fields: {}, body: r.text, left: 0, changes: r.changes.length ? r.changes : [{}], same: !r.changes.length } : { changes: [], left: 0 };
  };
  /** Say these words about a picture in the entries picked, as they were when they were looked at. A word left empty isn't touched. All of them, or none. */
  async function reword(me, name, asked, picks) {
    if (!me.may.includes('publish')) throw new Refused('Only people who may publish can change several entries at once.', 403);
    const p = await pictured(me, name), words = Object.fromEntries(LASTING.map(k => [k, String(asked[k] ?? '').replace(/[\p{Cc}\s]+/gu, ' ').trim()]).filter(([, v]) => v));
    if (!Object.keys(words).length) throw new Refused('Write something to say about it first.');
    const long = Object.keys(words).find(k => words[k].length > 1000); if (long) throw new Refused('Keep each under 1,000 letters.');
    return together(me, picks, only => sweep(me, saying(p.address, words), only), 'picture-words', 'Change what\'s said of a picture');
  }

  /** What's said of a picture where it's said most fully, for using it again: { said: { from, words } }. */
  function told(p) {
    const full = u => LASTING.filter(k => u.figure?.[k]).length, best = p.uses.reduce((a, b) => (b.figure && (!a || full(b) > full(a)) ? b : a), null);
    return best && full(best) ? { said: { from: best.title, words: Object.fromEntries(LASTING.filter(k => best.figure[k]).map(k => [k, best.figure[k]])) } } : {};
  }

  const mayTidy = me => ['edit-others', 'publish'].every(p => me.may.includes(p));
  const stored = address => site.media.folder + address.slice(site.media.address.length);
  /** Take pictures nothing uses off the site: `names`, as media() gives them. All of them, or none. */
  async function removePictures(me, names) {
    if (!mayTidy(me)) throw new Refused('You can\'t delete pictures. Ask an editor.', 403);
    named(me); names = [...new Set(names)];
    if (!names.length) throw new Refused('Tick at least one first.');
    if (names.length > MAX_AT_ONCE) throw new Refused(`Delete up to ${MAX_AT_ONCE} at a time.`);
    const free = (await media(me)).filter(p => !p.uses.length).map(p => p.name), used = new Set((await current()).flatMap(e => picturesOf(e.text)));
    const no = names.find(n => !free.includes(n) || used.has(`${site.media.address}/${n}`));
    if (no !== undefined) throw new Refused('One of those is used somewhere now, or has gone. Look again first.', 409);
    const at = names.map(n => stored(`${site.media.address}/${n}`)), files = (await repository.listing()).filter(f => at.includes(f.path)).map(({ path, sha }) => ({ path, sha }));
    try { await repository.remove({ files, name: `pictures-${files[0].sha.slice(0, 12)}`, message: `Delete ${files.length === 1 ? 'a picture' : `${files.length} pictures`} nothing uses`, author: { name: me.person.name, email: authorEmail(me.person.id) } }); }
    catch (e) { if (e instanceof PublishRefused) throw new Refused(e.message, 409); throw e; }
    for (const n of names) await noted(me, 'delete-picture', '', n);
    return { removed: names.length };
  }

  /** A picture's bytes, for someone who may open an entry that uses it. Drafts' pictures aren't on the site yet. */
  async function picture(me, name, slug, file) {
    const gone = new Refused('There\'s no such picture.', 404), address = `${site.media?.address}/${file}`;
    if (!site.media || !picturesIn(encodeURI(address), site.media.address).includes(address)) throw gone;
    let at = null;
    if (name === '-') { if (!(await media(me)).some(p => p.address === address)) throw gone; }
    else {
      at = locate(name, slug); const all = versions(at, await repository.load(at));
      if (!all.length || !all.every(v => mayOpen(me, v)) || !all.some(v => v.pictures.includes(address))) throw gone;
    }
    const bytes = await repository.bytes(`${site.media.folder}/${file}`, at), kind = bytes && kindOf(bytes);
    if (!kind) throw gone;
    return { bytes, type: TYPES[kind] };
  }

  /** What the next build will do to its page, if that differs from what's there now: 'on', 'off', 'change', or null. */
  function nextBuild(of, entry, built) {
    const will = standing(entry, clock()) === 'published', is = built !== undefined && standing(readEntry(of, built), builtAt ?? clock()) === 'published';
    return will ? (is ? 'change' : 'on') : is ? 'off' : null;
  }

  /** The entries this person may open, with their fields and text: the published ones, and drafts of new ones. */
  async function list(me, work = waiting()) {
    const [published, drafts, said, asked, approved, under] = await Promise.all([current(), work, notes?.latest(), suggestions?.counts(), activity?.approved(), activity?.under(me.person.id)]), out = [];
    for (const d of drafts) if (d.pr?.stage === 'ready' && d.text !== null) d.pr = stageNow(d.pr, approved?.get(`${d.collection}/${d.slug}`), await blobSha(d.text));
    const add = (name, slug, text, pr, isNew = false, { sha, built } = {}) => {
      const collection = site.collection(name); if (!collection || !site.pathOf(collection, slug)) return;
      const at = { site, collection, slug, entry: readEntry(collection, text) }; if (!mayOpen(me, at)) return;
      // With a draft waiting, whose text may be for fewer people, it has to be theirs to change as well. open() asks the same.
      const all = [at, ...(isNew ? [] : drafts.filter(d => d.collection === name && d.slug === slug).map(d => d.text !== null && { ...at, entry: readEntry(collection, d.text) }))], may = who => all.every(v => v && mayEdit(who, v));
      if (!all.every(v => v && mayOpen(me, v))) pr = null;   // that there's a draft isn't theirs to know
      const address = standing(at.entry, clock()) === 'published' && !isNew && collection.address ? addressOf(groups, collection, slug, at.entry).address : null;
      out.push({ collection: name, slug, values: at.entry.values, date: at.entry.values[collection.dates] ?? null, tags: collection.tagged ? [].concat(at.entry.values[collection.tagged] ?? []).map(String) : [], visibility: visibilityOf(at.entry).kind, groups: visibilityOf(at.entry).groups, onSite: isNew ? null : standing(at.entry, clock()), late: !isNew && !!collection.address && isLate(at.entry, builtAt, clock()), draft: pr ?? null, working: !!pr && !!under?.has(`${name}/${slug}`), mine: may({ ...me, may: me.may.filter(p => p !== 'edit-others') }), mayEdit: may(me), trashed: !isNew && inTrash(at.entry), address, soon: isNew || !collection.address || built === text ? null : nextBuild(collection, at.entry, built), ...(sha && { sha }), note: (pr && may(me) && said?.get(`${name}/${slug}`)) || null, text });
      if (out.at(-1).soon === 'on') out.at(-1).address = null;
    };
    // A draft of something on the site is searched too, by those who may open it.
    const texts = new Map(drafts.filter(d => d.text !== null && mayOpen(me, { site, collection: d.of, slug: d.slug, entry: readEntry(d.of, d.text) })).map(d => [`${d.collection}/${d.slug}`, d.text]));
    const draftOf = (c, s) => drafts.find(d => d.collection === c && d.slug === s)?.pr;
    for (const e of published) add(e.of.name, e.slug, e.text, draftOf(e.of.name, e.slug), false, e);
    for (const d of drafts) if (d.text !== null && !published.some(e => e.of.name === d.collection && e.slug === d.slug)) add(d.collection, d.slug, d.text, d.pr, true);
    for (const e of out) { const n = asked?.get(`${e.collection}/${e.slug}`); e.suggestions = n && e.mayEdit && !e.trashed ? n.waiting + (e.draft ? 0 : n.used) : 0; }
    for (const e of out) if (e.onSite !== null && texts.has(`${e.collection}/${e.slug}`)) { e.draftText = texts.get(`${e.collection}/${e.slug}`); const c = site.collection(e.collection); e.draftDate = readEntry(c, e.draftText).values[c.dates] ?? null; }
    return out;
  }

  /**
   * What someone can reach, for an admin: each entry that isn't simply public, and each they may change, with whether
   * they can read it on the site and open it in the CMS. The same rules decide as when they ask for themselves.
   */
  async function reach(me, who) {
    if (!me.may.includes('manage-people')) throw new Refused('Only people who manage people can see this.', 403);
    const out = [];
    for (const e of (await list(me)).filter(e => !e.trashed)) {
      const of = site.collection(e.collection), at = { site, collection: of, slug: e.slug, entry: readEntry(of, e.text) };
      // A draft may be stricter than what's on the site, so where there's one, ask as they would.
      const seen = e.draft ? await open(who, e.collection, e.slug).catch(x => { if (x instanceof Refused) return null; throw x; }) : { mayEdit: mayEdit(who, at) };
      const { address } = addressOf(groups, of, e.slug, at.entry), read = e.onSite === 'published' && address ? groups.mayRead(address, who.granted) : null;
      out.push({ collection: e.collection, slug: e.slug, values: e.values, visibility: e.visibility, groups: e.groups, onSite: e.onSite, draft: e.draft, read, open: e.draft ? !!seen : mayOpen(who, at), edit: !!seen?.mayEdit });
    }
    return out;
  }

  // Offer a new entry only where saving it could succeed: a contributor has to be able to be its author. save() still decides.
  const mayStart = (me, c) => c.create && (me.may.includes('edit-others') || (!!me.person.entry && c.fields.some(f => ['authors', 'author', 'editors'].includes(f.name))));
  const collections = me => site.collections.filter(c => !c.needs || me.may.includes(c.needs)).map(c => ({ ...c, create: mayStart(me, c) }));

  /** What the editor needs to draw a person's entries: collections, choices for relations, and groups to choose from. */
  async function describe(me) {
    if (!me.may.includes('open-drafts')) throw new Refused('Your account can\'t open the CMS yet.', 403);
    const entries = {}, work = waiting();
    const short = values => Object.fromEntries(Object.entries(values).filter(([, v]) => typeof v !== 'string' || v.length <= 200));
    for (const e of (await list(me, work)).filter(e => !e.trashed)) (entries[e.collection] ??= []).push({ slug: e.slug, ...short(e.values) });
    return { me: { person: me.person, may: me.may }, notes: !!notes, versions: !!kept, people: site.people, media: site.media && { address: site.media.address, pictures: (await media(me, work)).map(p => ({ label: p.label, path: p.address, url: p.url, draft: p.draft, ...told(p) })) }, entries, groups: groups.list.map(g => ({ slug: g.id, label: g.label, gate: g.gate })),
      collections: collections(me).map(({ name, label, one, kind, fields, create, address, part, dates }) => ({ name, label, one, kind, fields, create, address, part, dates, preview: !!render && previewable({ name, address }) })) };
  }
  return { quick, quickly, uses, suggest, decline, suggested, withdraw, open, renaming, combining, replacing, replaceAll, removePictures, byline, bylines, newByline, note, preview, check, unfinished, save, act, several, media, pictured, reword, picture, history, credit, deleted, version, exporting, exported, ownList, ownVersion, ownAdd, ownChange, list, reach, describe, collections };
}
