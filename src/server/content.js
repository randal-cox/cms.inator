/* cms.inator: opening and saving entries as the signed-in person. Decides who may; the repository does the writing. */
import { createGroups, parseGroup } from '../content/groups.js';
import { mayEdit, mayOpen, readEntry, visibilityOf } from '../content/entries.js';
import { addressOf } from '../content/access.js';
import { readFrontMatter, readYaml, writeFrontMatter, writeYaml } from '../content/yaml.js';
import { joinFrontMatter, splitFrontMatter } from '../content/frontmatter.js';
import { standing } from '../site/build.js';
import { PublishRefused, SaveConflict } from './github.js';
import { Refused } from './people.js';

export const MAX_BYTES = 1024 * 1024;

/**
 * @param {{ site: object, groups: object, repository: object, index: () => Promise<{ collection, slug, text }[]>, authorEmail: (personId: string) => string }} o
 *   `index`: every published entry, from the site's last build.
 *   `authorEmail`: the address put on commits. Never the person's real one: a repository may be public, and keeps it for good.
 */
export function createContent({ site, groups, repository, index, authorEmail, now: clock = Date.now }) {
  function locate(name, slug) {
    const collection = site.collection(name), path = collection && site.pathOf(collection, slug);
    if (!path) throw new Refused('There\'s no such entry.', 404);
    return { collection: collection.name, slug, path, of: collection };
  }
  // Judged by the published entry, and by the draft as well, so an unreviewed draft can't widen who may see or edit.
  const versions = (at, now) => [now.published, now.draft ? now.text : null].filter(t => t !== null).map(text => ({ site, collection: at.of, slug: at.slug, entry: readEntry(at.of, text) }));

  async function open(me, name, slug) {
    const at = locate(name, slug), now = await repository.load(at), all = versions(at, now);
    if (now.text === null) throw new Refused('There\'s no such entry.', 404);
    // The same answer as for an entry that doesn't exist, so a title in an address can't be tested for.
    if (!all.every(v => mayOpen(me, v))) throw new Refused('There\'s no such entry.', 404);
    const editable = all.every(v => mayEdit(me, v)), site_ = now.published === null ? null : standing(all[0].entry, clock());
    const { address } = now.published === null ? { address: null } : addressOf(groups, at.of, slug, all[0].entry);
    return { collection: at.collection, slug, text: now.text, sha: now.sha, draft: now.draft, pr: now.pr, mayEdit: editable, onSite: site_, address: site_ === 'published' ? address : null, actions: editable ? actionsFor(me, at.of, now, site_) : [], access: accessOf(all.at(-1)) };
  }

  /** What this person may do with an entry they may edit, besides saving. act() asks this same question again. */
  function actionsFor(me, of, now, onSite) {
    const may = p => me.may.includes(p);
    if (now.pr) return [now.pr.stage === 'draft' && !may('publish') && 'submit', now.pr.stage === 'review' && may('mark-ready') && 'approve', now.pr.stage !== 'draft' && 'return', may('publish') && 'publish', 'discard'].filter(Boolean);
    if (now.draft || !may('publish') || !of.fields.some(f => f.name === 'draft')) return [];
    return onSite === 'off' ? ['republish'] : onSite ? ['unpublish'] : [];
  }

  /** Who may read an entry, and who may change it, in words. */
  function accessOf({ collection, entry }) {
    const v = visibilityOf(entry), label = id => groups.get(id)?.label ?? id, list = key => (entry.unreadable.includes(key) ? [] : [].concat(entry.values[key] ?? []).map(String));
    const reach = ids => groups.list.filter(g => groups.expand([g.id]).some(x => ids.includes(x))).map(g => g.label);
    return { read: v.kind === 'groups' ? reach(v.groups) : [v.kind === 'unlisted' ? 'Anyone with the address' : 'Everyone'],
      edit: { roles: groups.list.filter(g => groups.permissions([g.id]).includes('edit-others') && (!collection.needs || groups.permissions([g.id]).includes(collection.needs))).map(g => g.label), names: [...new Set([...list('authors'), ...list('author'), ...list('editors')])].map(id => groups.get(id) ? label(id) : id) } };
  }

  const fieldsOf = (of, text) => (of.kind === 'data' ? readYaml(text) : readFrontMatter(splitFrontMatter(text).frontMatter)).values;
  function withFields(of, text, changes) {
    if (of.kind === 'data') return writeYaml(text, changes);
    const { frontMatter, body } = splitFrontMatter(text);
    return joinFrontMatter({ frontMatter: writeFrontMatter(frontMatter, changes), body });
  }

  /**
   * Submit, approve, return, publish, discard, unpublish, or republish. `sha` is the version the person was looking at.
   * Publishing needs `publish` and the right to edit this entry, so a role with only the first publishes only its own.
   */
  async function act(me, name, slug, { action, sha }) {
    const at = locate(name, slug), seen = await open(me, name, slug);
    if (!seen.mayEdit) throw new Refused('You can\'t change this entry. Ask one of its authors or an editor.', 403);
    if (!seen.actions.includes(action)) throw new Refused('That can\'t be done now. Reload to see where this entry stands.', 409);
    if (sha !== seen.sha) throw new SaveConflict();
    const stage = { submit: 'review', approve: 'ready', return: 'draft' }[action];
    try {
      if (stage) await repository.setStage(at, stage);
      else if (action === 'discard') await repository.discard(at);
      else {
        // Published without a date: it's today's. Taken off, or put back: a small change of its own, in the history like any other.
        const today = new Date(clock()).toISOString().slice(0, 10), values = fieldsOf(at.of, seen.text);
        const changes = action === 'unpublish' ? { draft: true } : { ...(values.draft === true && { draft: undefined }), ...(at.of.fields.some(f => f.name === 'published') && !values.published && { published: today }) };
        let last = sha;
        if (Object.keys(changes).length) last = (await save(me, name, slug, { text: withFields(at.of, seen.text, changes), sha })).sha;
        await repository.publish({ ...at, sha: last });
      }
    } catch (e) { if (e instanceof PublishRefused) throw new Refused(e.message, 409); throw e; }
    return open(me, name, slug).catch(e => { if (e instanceof Refused && e.status === 404) return { gone: true }; throw e; });
  }

  /** An entry's versions, for someone who may open it as it is now. */
  async function history(me, name, slug) {
    const now = await open(me, name, slug);
    return { sha: now.sha, mayEdit: now.mayEdit, draft: now.draft, versions: await repository.history(locate(name, slug)) };
  }

  /** One version's text. It has to be this entry's, and an older version's own limits still hold. */
  async function version(me, name, slug, id) {
    const at = locate(name, slug), { versions } = await history(me, name, slug), found = versions.find(v => v.id === id);
    if (!found) throw new Refused('There\'s no such version.', 404);
    const text = await repository.version(at, id);
    if (text !== null && !mayOpen(me, { site, collection: at.of, slug, entry: readEntry(at.of, text) })) throw new Refused('This version was only for a group you\'re not in.', 403);
    return { ...found, text };
  }

  async function save(me, name, slug, { text, sha, restore }) {
    const at = locate(name, slug);
    if (restore !== undefined) {
      if (text !== undefined || typeof restore !== 'string') throw new Refused('Send either a text or a version to restore.');
      ({ text } = await version(me, name, slug, restore));
      if (text === null) throw new Refused('The entry wasn\'t there in that version.');
    }
    if (typeof text !== 'string' || !(sha === null || typeof sha === 'string')) throw new Refused('Send the entry\'s text and the sha it was opened with.');
    if (new TextEncoder().encode(text).length > MAX_BYTES) throw new Refused('That\'s too long to save (over 1 MB).', 413);
    if (text.includes('\0')) throw new Refused('That text can\'t be saved: it contains binary characters.');
    if (!me.may.includes('open-drafts')) throw new Refused('Your account can\'t save drafts yet.', 403);
    if (!me.person.name) throw new Refused('Add your name on your account page first, so your edits carry it.', 403);

    const now = await repository.load(at), before = versions(at, now), after = { site, collection: at.of, slug, entry: readEntry(at.of, text) };
    if (before.length && !before.every(v => mayOpen(me, v))) throw new Refused('There\'s no such entry.', 404);
    if (before.length && !before.every(v => mayEdit(me, v))) throw new Refused('You can\'t edit this entry. Ask one of its authors or a curator.', 403);
    if (!before.length) {
      if (!at.of.create) throw new Refused(`New entries can't be added to ${at.of.label}.`, 403);
      if (!mayEdit(me, after)) throw new Refused('Add yourself to the authors, so you can go on editing this. If you can\'t find yourself there, ask an admin to link your account to your page.', 403);
    }
    if (restore !== undefined && text === now.text) throw new Refused('That version is the same as the current one.');
    const v = visibilityOf(after.entry);
    if (v.problem) throw new Refused(`"visibility" ${v.problem}.`);
    const unknown = v.groups.filter(g => !groups.get(g));
    if (unknown.length) throw new Refused(`"visibility" names a group that doesn't exist: ${unknown.join(', ')}.`);
    if (at.of.folder === site.groupsFolder) {
      try { createGroups({ ...groups.definitions, [slug]: parseGroup(slug, text) }); } catch (e) { throw new Refused(e.message); }
    }
    const saved = await repository.save({ ...at, text, sha, message: `${restore ? 'Restore' : now.text === null ? 'Add' : 'Edit'} ${at.of.one.toLowerCase()} "${slug}"`, trailer: restore ? `Restored-from: ${restore}` : '',
      author: { name: me.person.name, email: authorEmail(me.person.id) }, body: `Saved on the site by ${me.person.name.replace(/[@#<>[\]()*_`]/g, '')}.` });
    return { sha: saved.sha, pr: saved.pr, created: saved.created, actions: (await open(me, name, slug).catch(() => null))?.actions ?? [] };
  }
  /** The entries this person may open, with their fields: the published ones, and drafts of new ones. */
  async function list(me) {
    const [published, drafts] = await Promise.all([index(), repository.drafts()]), out = [];
    const add = (name, slug, text, pr, isNew = false) => {
      const collection = site.collection(name); if (!collection || !site.pathOf(collection, slug)) return;
      const at = { site, collection, slug, entry: readEntry(collection, text) };
      if (mayOpen(me, at)) out.push({ collection: name, slug, values: at.entry.values, visibility: visibilityOf(at.entry).kind, groups: visibilityOf(at.entry).groups, onSite: isNew ? null : standing(at.entry, clock()), draft: pr ?? null, mine: mayEdit({ ...me, may: me.may.filter(p => p !== 'edit-others') }, at), mayEdit: mayEdit(me, at) });
    };
    const draftOf = (c, s) => drafts.find(d => d.collection === c && d.slug === s)?.pr;
    for (const e of published) add(e.collection, e.slug, e.text, draftOf(e.collection, e.slug));
    for (const d of drafts) if (!published.some(e => e.collection === d.collection && e.slug === d.slug)) {
      const collection = site.collection(d.collection), path = collection && site.pathOf(collection, d.slug), now = path && await repository.load({ ...d, path });
      if (now?.text != null) add(d.collection, d.slug, now.text, d.pr, true);
    }
    return out;
  }

  // Offer a new entry only where saving it could succeed: a contributor has to be able to be its author. save() still decides.
  const mayStart = (me, c) => c.create && (me.may.includes('edit-others') || (!!me.person.entry && c.fields.some(f => ['authors', 'author', 'editors'].includes(f.name))));
  const collections = me => site.collections.filter(c => !c.needs || me.may.includes(c.needs)).map(c => ({ ...c, create: mayStart(me, c) }));

  /** What the editor needs to draw a person's entries: collections, choices for relations, and groups to choose from. */
  async function describe(me) {
    if (!me.may.includes('open-drafts')) throw new Refused('Your account can\'t open the CMS yet.', 403);
    const entries = {};
    const short = values => Object.fromEntries(Object.entries(values).filter(([, v]) => typeof v !== 'string' || v.length <= 200));
    for (const e of await list(me)) (entries[e.collection] ??= []).push({ slug: e.slug, ...short(e.values) });
    return { me: { person: me.person, may: me.may }, people: site.people, entries, groups: groups.list.map(g => ({ slug: g.id, label: g.label })),
      collections: collections(me).map(({ name, label, one, kind, fields, create }) => ({ name, label, one, kind, fields, create })) };
  }
  return { open, save, act, history, version, list, describe, collections };
}
