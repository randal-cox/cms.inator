/* cms.inator: the entry editor. The entry's fields on top, drawn from its collection, and draft.inator below for the
   text. It uses draft.inator only through mountEditor's own interface, never the elements inside it, so what the text
   is typed into can change. Saving is the host's: `save(text, sha, slug)`. Plain browser JavaScript; the parts without a page also
   run in Node. */
import { joinFrontMatter, splitFrontMatter } from '../content/frontmatter.js';
import { readFrontMatter, readYaml, writeFrontMatter, writeYaml } from '../content/yaml.js';
import { checkDetails, drawDetails } from './details.js';
import { BUILT_IN, SERIES } from '../content/menu.js';
import { watchArrivals } from '../content/arrivals.js';
import { figuresIn, lacking, withWords } from '../content/figure.js';
import { changeFor } from '../content/quote.js';
import { combine, combineFields, undone } from '../content/combine.js';
import { readPassages, zonesOf } from '../content/passages.js';
import { readDate } from '../content/dates.js';
import { keptWork } from './kept-work.js';

/** An address made from a title: "Reading the tide!" → "reading-the-tide". */
export const slugFrom = title => title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');

/** A new entry's text: its fields' defaults, and its writer as an author where the collection has authors. */
export function newEntry(collection, me, { on } = {}) {
  const values = {};
  for (const f of collection.fields) if (f.default !== undefined && f.name !== 'body') values[f.name] = f.default;
  const authors = collection.fields.find(f => f.name === 'authors' || f.name === 'author');
  if (authors && me.person.entry) values[authors.name] = authors.multiple ? [me.person.entry] : me.person.entry;
  if (/^\d{4}-\d\d-\d\d$/.test(on ?? '') && collection.fields.some(f => f.name === (collection.dates ?? 'published'))) values[collection.dates ?? 'published'] = on;
  return collection.kind === 'data' ? writeYaml('', values) : writeFrontMatter('', values);
}

/**
 * A new entry made from another one's text. It's as restricted as the one it came from. What belongs to that one alone is left
 * out: its date, whether it's held back, its old addresses, and who may edit it. Its author is whoever makes the copy.
 */
export function copyOf(collection, text, me) {
  const { frontMatter, body } = splitFrontMatter(text), { values, order, stray } = readFrontMatter(frontMatter), changes = {};
  if (stray !== null || (order.includes('visibility') && !('visibility' in values))) throw new Error('This can\'t be copied until its front matter is put right, since who may read it isn\'t clear.');
  for (const k of order) if ([collection.dates ?? 'published', 'draft', 'trashed', 'formerly', 'editors', 'featured'].includes(k) || ['published', 'draft', 'trashed'].includes(k.toLowerCase())) changes[k] = undefined;
  for (const f of collection.fields) if (f.name === 'draft' && f.default !== undefined) changes.draft = f.default;
  const authors = collection.fields.find(f => f.name === 'authors' || f.name === 'author');
  if (authors && me.person.entry) changes[authors.name] = authors.multiple ? [me.person.entry] : me.person.entry;
  if (values.title) changes.title = `Copy of ${values.title}`;
  return writeFrontMatter(frontMatter, changes) + body;
}

/** The collection's fields, with real choices for those cms.inator gives meaning to: `visibility`, `editors`, and the site's `menu`. */
export function fieldsFor(collection, { groups, people, entries, collections = [] }, values = {}) {
  return collection.fields.map(f => {
    if (f.name === 'visibility') return { ...f, widget: 'select', label_singular: 'audience', none: 'Everyone', multiple: Array.isArray(values.visibility),
      hint: f.hint ?? 'Choose a role to keep it for the people in it.',
      options: [{ value: 'public', label: 'Everyone' }, { value: 'unlisted', label: 'Anyone with the address (not listed)' }, ...groups.filter(g => g.gate !== null || [].concat(values.visibility ?? []).includes(g.slug)).map(g => ({ value: g.slug, label: `Only ${g.label}` }))] };
    if (f.name === 'editors') return { ...f, widget: 'select', label_singular: 'person or group', multiple: true,
      options: [...(entries[people] ?? []).map(p => ({ value: p.slug, label: String(p.name ?? p.title ?? p.slug) })), ...groups.map(g => ({ value: g.slug, label: `Everyone in ${g.label}` }))] };
    if (f.name === 'menu' && collection.name === 'settings') return { ...f, label_singular: 'menu item', ordered: true, options: [...[...BUILT_IN, ...(collections.some(c => c.name === 'series') ? [SERIES] : [])].map(([value, label]) => ({ value, label, hint: value })),
      ...collections.filter(c => c.address).flatMap(c => (entries[c.name] ?? []).filter(e => !e.visibility || e.visibility === 'public').map(e => { const value = c.address.replaceAll('{slug}', e.slug); return { value, label: String(e.title ?? e.name ?? e.slug), hint: value }; }))] };
    // Whose name comes first, and which part comes first, are the writer's to say.
    if (f.widget === 'relation' && f.multiple && ['authors', 'parts'].includes(f.name)) return { ...f, ordered: true };
    return f;
  });
}

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v === true) n.setAttribute(k, ''); else if (v !== false && v != null) n.setAttribute(k, v);
  n.append(...kids.filter(k => k != null && k !== false));
  return n;
};

/**
 * @param {HTMLElement} root
 * @param {object} o
 * @param {object} o.collection  { name, label, one, kind: 'page' | 'data', fields }
 * @param {string} o.slug  '' for a new entry: its address is made from its title until the writer changes it.
 * @param {string} o.text  The whole file.  @param {string | null} o.sha  The revision it is.
 * @param {boolean} o.mayEdit  False shows it without letting it be changed. (The server decides; this is only what to draw.)
 * @param {{ url, number } | null} [o.pr]  Its draft pull request.
 * @param {object} o.site  { me, people, groups, entries }, as GET /cms/api/site gives them.
 * @param {object} [o.draft]  draft.inator: { mountEditor, renderArticle }. Needed for entries with text.
 * @param {object} [o.editorOptions]  More options for mountEditor: render, previewClass, images, blocks, citations…
 * @param {(text: string, sha: string | null, slug: string) => Promise<{ sha, pr }>} o.save  May throw an error with `conflict: true`.
 *   With `renamed`, { from: to }, pictures got their lasting addresses, and the text follows.
 * @param {{ base: string, text: string, sha: string } | null} [o.apart]  What the site has that this draft hasn't, if it was changed outside it since. A save that has both gives its sha last.
 * @param {() => Promise<object>} [o.newer]  The entry as saved now, after a conflict: { text, sha, pr, mayEdit, actions, suggestions }.
 * @param {(file: File) => string} [o.upload]  Takes a new picture, and gives the address to write until it's saved.
 * @param {object} [o.pictures]  Cropping and turning: `used(text)` gives [{ path, label, url, original }], `edit(path)` a promise of
 *   the new picture's address or null, `original(path)` the address of what it was cut from, and `swap(text, from, to)` the text with one for the other.
 * @param {() => Promise<string[]>} [o.check]  What's unfinished in it as last saved, asked before it's sent on or published.
 * @param {(slug: string) => void} [o.saved]  After each save.
 * @param {string} [o.did]  What was just done to it, if that's why the page opened again: 'publish', 'approve'…
 * @param {Storage | null} [o.storage]  Where unsaved work is kept, in this browser.
 * @param {object} [o.versions]  Keeps the writer's own versions of the text (own-versions.js). draft.inator's Versions panel shows them.
 * @returns {{ text: string, title: string, dirty: boolean, save(): Promise<boolean>, close(): void }}
 */
export function mountEntry(root, o) {
  const data = o.collection.kind === 'data', { mayEdit } = o;
  let { slug, sha, pr, apart = null } = o, joining = null, base = o.text, saving = false, parts, panel, article = null, slugTouched = false, conflict = false, offered = false;
  const arrivals = watchArrivals();
  const isNew = sha === null, split = t => (data ? { frontMatter: t, body: '' } : splitFrontMatter(t));
  // By the address it has now: a new entry gets one at its first save.
  const key = () => `cms:${o.site.me.person.id}:${o.collection.name}/${slug}`, storage = o.storage ?? null, keeping = keptWork(storage, o.site.me.person.id, o.collection.name);
  const store = { set: v => keeping.set(slug, v) }, copyNow = () => ({ text: whole(), sha, at: Date.now(), arrived: arrivedIn(), used: [...used.keys()], ...(isNew && !slug && { address: address.value, typed: slugTouched }) });

  const status = el('span', { class: 'cms-status', role: 'status' }), prLink = el('span', { class: 'cms-pr' });
  const saveButton = mayEdit && el('button', { type: 'button', class: 'di-primary' }, 'Save');
  const heading = el('h1', { class: 'cms-kind', tabindex: '-1' });
  const showHeading = () => heading.replaceChildren(...(slug ? [o.collection.one, el('span', { class: 'di-sr' }, `: ${titled()}`)] : [`New ${o.collection.one.toLowerCase()}`]));
  const bar = el('header', { class: 'cms-bar' }, el('a', { href: o.collection.part === 'roles' ? '/cms/roles' : o.collection.part === 'settings' ? '/cms/' : `/cms/content/${encodeURIComponent(o.collection.name)}` }, o.collection.part === 'settings' ? 'Dashboard' : o.collection.label), heading, prLink, status, saveButton);
  // Notes go with the draft, and are for the people working on it.
  const notes = el('details', { class: 'cms-notes', hidden: true }), noteList = el('ul'), noteBox = el('textarea', { rows: 2, id: 'cms-note', maxlength: 2000 });
  const noteButton = el('button', { type: 'button' }, 'Add note'), noteForm = el('div', { class: 'cms-note-form' }, el('label', { for: 'cms-note' }, 'A note for the others working on this'), noteBox, noteButton);
  const noteSummary = el('summary'); notes.append(noteSummary, noteList, noteForm);
  let noted = [];
  function showNotes(list, may) {
    noted = list;
    const did = { return: 'sent it back', submit: 'asked for a review', approve: 'approved it' };
    noteSummary.textContent = list.length ? `Notes (${list.length})` : 'Notes'; notes.hidden = !list.length && !may; notes.open = list.length > 0; noteForm.hidden = !may;
    noteList.replaceChildren(...list.map(n => el('li', {}, el('strong', {}, n.by), ` ${did[n.action] ?? ''} `, el('time', { datetime: new Date(n.at).toISOString() }, new Date(n.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })), el('p', {}, n.text))));
  }
  let noting = false;
  noteButton.addEventListener('click', async () => {
    if (noting) return; const text = noteBox.value; noting = true; noteButton.setAttribute('aria-disabled', 'true');
    try { const r = await o.note(text); if (noteBox.value === text) noteBox.value = ''; showNotes(r.notes, true); say('Note added'); } catch (e) { say(e.message, 'cms-bad'); } finally { noting = false; noteButton.removeAttribute('aria-disabled'); }
  });
  // What readers have suggested. Using one changes the text here, as if it had been typed; it's marked as used with the next save.
  const asked = el('details', { class: 'cms-notes cms-asked', hidden: true }), askedSummary = el('summary'), askedList = el('ul'), used = new Map(); let suggested = o.suggestions ?? [];
  asked.append(askedSummary, askedList);
  function showSuggested() {
    asked.hidden = !suggested.length; askedSummary.textContent = `Suggestions from readers (${suggested.length})`;
    askedList.replaceChildren(...suggested.map(s => {
      const change = s.text !== s.quote, button = (label, act) => { const b = el('button', { type: 'button', 'data-id': String(s.id), 'aria-label': `${label}: ${s.quote.slice(0, 60)}` }, label); b.addEventListener('click', () => { if (saving) say('Wait for the save to finish, then try again.'); else act(b); }); return b; };
      return el('li', {}, el('strong', {}, s.by), ' ', el('time', { datetime: new Date(s.at).toISOString() }, new Date(s.at).toLocaleDateString(undefined, { dateStyle: 'medium' })), el('p', {}, change ? el('del', {}, s.quote) : s.quote, change && s.text ? ' ' : null, change && s.text ? el('ins', {}, s.text) : null), s.why ? el('p', { class: 'cms-because' }, s.why) : null,
        used.get(s.id) ? nowReads(used.get(s.id)) : null, used.has(s.id) ? el('p', {}, 'Marked as used. That counts once you save a change. ', button('Undo', () => unuse(s))) : el('p', { class: 'cms-answers' }, change && article ? button('Use it', () => use(s)) : null, button('I\'ve done it by hand', () => { used.set(s.id, null); showSuggested(); stayAt(s.id); say('Marked as used once you save a change'); }), button(change ? 'Decline' : 'Answer', () => turnDown(s, change))));
    }));
  }
  /** The words around a change just made, since the text itself may be out of sight. */
  const nowReads = ({ now, start, put }) => { const line = now.lastIndexOf('\n', start - 1) + 1, stop = now.indexOf('\n', start + put.length), a = now.slice(line, start), b = now.slice(start + put.length, stop < 0 ? undefined : stop), near = 80;
    return el('p', { class: 'cms-reads' }, 'It now reads: ', a.length > near ? '…' + a.slice(-near).replace(/^\S*\s/, '') : a, put ? el('ins', {}, put) : null, b.length > near ? b.slice(0, near).replace(/\s\S*$/, '') + '…' : b); };
  const stayAt = id => ([...askedList.querySelectorAll('button')].find(b => b.getAttribute('data-id') === String(id)) ?? askedSummary).focus();
  function use(s) {
    const was = article.text, c = changeFor(was, s.quote, s.text);
    if (!('put' in c)) { say(c.marked ? 'There\'s a link, emphasis, a new paragraph, or a brace among those words. Make the change by hand.' : c.found ? `Those words are in the text ${c.found} times. Make the change by hand.` : 'Those words aren\'t in the text as it is now. Make the change by hand, if it still applies.', 'cms-bad'); return; }
    article.text = was.slice(0, c.start) + c.put + was.slice(c.end); arrivals.changed(article.text); if (c.put) arrivals.add({ kind: 'suggestion', text: c.put });
    used.set(s.id, { was, now: article.text, start: c.start, put: c.put }); seen = null; check(); showSuggested(); stayAt(s.id); say('Changed in the text. Save to keep it');
  }
  function unuse(s) {
    const did = used.get(s.id);
    if (did && article.text !== did.now) { say('The text has changed since, so put it back by hand.', 'cms-bad'); used.delete(s.id); showSuggested(); stayAt(s.id); return; }
    if (did) article.text = did.was;
    used.delete(s.id); seen = null; check(); showSuggested(); stayAt(s.id);
  }
  function turnDown(s, change) {
    const reply = el('textarea', { rows: 2, id: 'cms-reply', maxlength: 2000 });
    ask(change ? 'Decline this suggestion?' : 'Answer this?', [change ? 'Decline' : 'Send', async () => {
      try { const r = await o.decline(s.id, reply.value); suggested = r.suggestions; notice.hidden = true; showSuggested(); say(change ? 'Declined' : 'Answered'); (askedList.querySelector('button') ?? heading).focus(); } catch (e) { say(e.message, 'cms-bad'); }
    }], ['Cancel', () => { notice.hidden = true; stayAt(s.id); }]);
    notice.firstChild.after(el('div', { class: 'cms-why' }, el('label', { for: 'cms-reply' }, 'A few words for whoever sent it (optional)'), reply)); reply.focus();
  }
  const access = o.access && el('details', { class: 'cms-access' }, el('summary', {}, 'Who can see and change this'), el('p', {}, el('strong', {}, 'Can read: '), o.access.read.join(', ')), o.access.parts && el('p', {}, el('strong', {}, 'Can read every part of it: '), o.access.parts.join(', ')), el('p', {}, el('strong', {}, 'Can change: '), [...o.access.edit.names.map(n => { const p = (o.site.entries[o.site.people] ?? []).find(x => x.slug === n); return String(p?.name ?? n); }), ...o.access.edit.roles].join(', ') || 'nobody yet'));
  const strayed = el('div', { class: 'cms-apart', hidden: true }), notice = el('div', { class: 'cms-notice', hidden: true }), fields = el('fieldset', { class: 'cms-fields', disabled: !mayEdit }, el('legend', { class: 'di-sr' }, 'Fields'));
  const host = el('div'), text = el('div', { class: 'cms-text' });
  fields.append(host);
  // The rest of the fields fold into a line, so the text is on the first screen. A new entry, one that's only fields, and one with something
  // to put right show them all; otherwise it's as the writer last left it.
  const foldLine = el('span', { class: 'cms-fold-line' }), foldSummary = el('summary', {}, el('strong', {}, 'Details'), ' ', foldLine), foldKey = 'cms:details-open';
  const remembered = () => { try { return storage?.getItem(foldKey) === '1'; } catch { return false; } };
  const fold = !data && el('details', { class: 'cms-fold', open: isNew || remembered() }, foldSummary);
  if (fold) foldSummary.addEventListener('click', () => { try { if (fold.open) storage?.removeItem(foldKey); else storage?.setItem(foldKey, '1'); } catch { /* it opens all the same */ } });
  const dayOf = v => { const t = readDate(v); return t === null ? String(v) : new Date(t).toLocaleDateString(undefined, { dateStyle: 'medium', ...(/^\d{4}-\d\d-\d\d$/.test(v) && { timeZone: 'UTC' }) }); };
  const showFold = () => { if (fold && panel) foldLine.textContent = panel.brief(dayOf); };
  // A new entry's address. Once saved it stays: moving an entry breaks links to it.
  const address = isNew && el('input', { type: 'text', id: 'cms-slug', 'aria-describedby': 'cms-slug-error', spellcheck: 'false', autocomplete: 'off' });
  const addressError = isNew && el('p', { class: 'di-field-error', id: 'cms-slug-error', hidden: true });
  if (isNew) fields.append(el('p', { class: 'cms-slug' }, el('label', { for: 'cms-slug' }, 'Address'), address), addressError);
  // The pictures this entry uses, to crop or turn. Listed again only when they change, so nothing moves under the pointer.
  const pictures = el('details', { class: 'cms-pictures', hidden: true }), pictureSummary = el('summary'), pictureList = el('ul');
  pictures.append(pictureSummary, pictureList); let listed = null;
  const listOf = all => (all.length < 3 ? all.join(' and ') : `${all.slice(0, -1).join(', ')}, and ${all.at(-1)}`);
  function showPictures() {
    if (!mayEdit || !o.pictures) return;
    const used = o.pictures.used(whole()).map(p => ({ ...p, add: article && p.said ? lacking(article.text, p.path, p.said.words) : [] })), now = JSON.stringify(used); if (now === listed) return;
    listed = now; pictures.hidden = !used.length; pictureSummary.textContent = `Pictures here (${used.length})${used.some(p => p.add.length) ? ': details to add' : ''}`;
    pictureList.replaceChildren(...used.map((p, i) => {
      const crop = el('button', { type: 'button', 'data-path': p.path, 'aria-label': `Crop or turn ${p.label}` }, 'Crop or turn'), back = p.original && el('button', { type: 'button', 'aria-label': `Use the original of ${p.label}` }, 'Use the original');
      crop.addEventListener('click', async () => {
        if (saving) { say('Wait for the save to finish, then try again.'); return; }
        try { const to = await o.pictures.edit(p.path); if (to) { swap(p.path, to); if (article && figuresIn(article.text).some(f => f.src === to && f.alt)) say('Cropped. Check that its description still fits.'); } else crop.focus(); } catch (e) { say(e.message, 'cms-bad'); }
      });
      if (back) back.addEventListener('click', () => { if (!saving) swap(p.path, o.pictures.original(p.path)); });
      const NAMES = { alt: 'description', credit: 'credit', licence: 'licence', source: 'source' };
      const fill = p.add.length > 0 && el('button', { type: 'button', 'aria-describedby': `cms-said-${i}` }, `Add its ${listOf(p.add.map(k => NAMES[k]))}`);
      if (fill) fill.addEventListener('click', () => {
        if (saving) { say('Wait for the save to finish, then try again.'); return; }
        article.text = withWords(article.text, p.path, p.said.words); arrivals.changed(article.text); check(); showPictures(); say('Added. Save to keep it');
        [...pictureList.querySelectorAll('button')].find(b => b.getAttribute('data-path') === p.path)?.focus();
      });
      return el('li', {}, el('img', { src: p.url, alt: '' }), el('span', {}, p.label), crop, back, fill, fill && el('p', { class: 'cms-said', id: `cms-said-${i}` }, `As in “${p.said.from}”: ${p.add.map(k => p.said.words[k]).join(' · ')}`));
    }));
  }
  function swap(from, to) {
    draw(o.pictures.swap(whole(), from, to)); check(); showPictures();
    [...pictureList.querySelectorAll('button')].find(b => b.getAttribute('data-path') === to)?.focus();
  }
  const asides = el('div', { class: 'cms-asides' }); asides.append(pictures); fields.append(asides);
  // Parts for some readers, at the cursor or around what's selected.
  const gated = (o.site.groups ?? []).filter(g => g.gate);
  if (mayEdit && !data && o.collection.address && gated.length) {
    const who = el('select', { id: 'cms-only' }, ...gated.map(g => el('option', { value: g.slug }, g.label))), add = el('button', { type: 'button' }, 'Add a part at the cursor'), sample = el('pre'), showSample = () => { sample.textContent = `{access ${who.value || gated[0].slug}}\n…\n{access otherwise}\n…\n{access end}`; };
    who.addEventListener('change', showSample); showSample();
    add.addEventListener('click', () => {
      if (saving) { say('Wait for the save to finish, then try again.'); return; }
      // insert() replaces what's selected, without saying what that was. So take it out first, and put it back inside the part.
      const { label, slug: group } = gated.find(g => g.slug === who.value) ?? gated[0], was = article.text, { start } = article.insert(''), after = article.text, picked = was.slice(start, start + was.length - after.length);
      const before = after.slice(0, start), rest = after.slice(start);
      article.insert(`${!before.trim() || /\n\s*\n$/.test(before) ? '' : '\n\n'}{access ${group}}\n\n${picked.trim() || `What ${label} read here.`}${picked.trim() ? '' : '\n\n{access otherwise}\n\nWhat everyone else reads here.'}\n\n{access end}${/^\s*\n\s*\n/.test(rest) ? '' : rest.trim() ? '\n\n' : '\n'}`, { at: start });
      const { problem } = readPassages(article.text);
      if (problem && !readPassages(was).problem) { article.text = was; check(); say('A part can\'t go inside another one. Put the cursor outside it, then try again.', 'cms-bad'); return; }
      check(); say(picked.trim() ? `What you selected is now only for ${label}. Everyone else gets the page without it` : 'Added at the cursor');
    });
    asides.append(el('details', { class: 'cms-access cms-only' }, el('summary', {}, 'Parts for some readers only'), el('p', {}, 'Put lines like these around part of the text, or select that part and use the button. Everyone else gets the page without it, or with what comes after {access otherwise}, which you can leave out. Only people in the group, and this entry\'s authors, will be able to open it here.'),
      el('p', { class: 'cms-only-for' }, el('label', { for: 'cms-only' }, 'For'), who, add), sample));
  }
  if (access) asides.append(access);
  // The bar, and anything it has to say, stays in sight while the text is scrolled.
  root.replaceChildren(el('div', { class: 'di-editor cms-entry cms-top' }, bar, strayed, notice), el('div', { class: 'di-editor cms-entry' }, notes, asked, fields), text);

  const say = (message, kind = '') => { status.textContent = message; status.className = 'cms-status ' + kind; };
  // The moves this person may make with it, as the server said. It asks itself again when one is pressed.
  const MOVES = { submit: 'Send for review', approve: 'Approve', return: 'Back to draft', publish: 'Publish', discard: 'Discard draft', unpublish: 'Take off the site', republish: 'Put back on the site', rename: 'Change address…', combine: 'Combine with another…', trash: 'Move to trash', untrash: 'Take out of the trash' }, MORE = ['unpublish', 'rename', 'combine', 'trash'], CHECKED = ['submit', 'approve', 'publish'];
  const DONE = { submit: 'Sent for review', approve: 'Approved', return: 'Sent back to draft', publish: 'Published', discard: 'Draft discarded', unpublish: 'Taken off the site', republish: 'Back on the site', untrash: 'Out of the trash' };
  const ASKS = { discard: o.onSite === null ? 'Throw this draft away? It has never been on the site, so there\'s nothing left of it here. If you may want the words again, download a copy first.' : 'Set this draft aside? The site stays as it is.', unpublish: 'Take this off the site? You can put it back whenever you like.', trash: 'Move this to the trash? It comes off the site, and keeps its history. You can take it out again.' };
  const moves = el('span', { class: 'cms-moves' });
  let actions = o.actions ?? [];
  function showMoves() {
    const list = o.act ? actions : [];
    const button = a => {
      const b = el('button', { type: 'button', class: a === 'publish' ? 'cms-publish' : null }, MOVES[a]);
      if (a === 'return' && o.mayNote) { b.addEventListener('click', () => askWhy(b)); return b; }
      b.addEventListener('click', () => { const menu = b.closest('details'); if (menu) menu.open = false; if (a === 'rename' || a === 'combine') location.href = `/cms/${a}/${encodeURIComponent(o.collection.name)}/${encodeURIComponent(slug)}`; else if (ASKS[a]) { if (o.uses && ['trash', 'unpublish'].includes(a)) usedFirst(a, b); else { ask(ASKS[a], [MOVES[a], () => move(a)], ['Cancel', () => back(b)]); [...notice.querySelectorAll('button')].at(-1).focus(); } } else if (CHECKED.includes(a)) checked(a, b); else move(a); });
      return b;
    };
    const more = list.filter(a => MORE.includes(a));
    const copy = slug && o.collection.create && !data && el('a', { href: `/cms/new/${encodeURIComponent(o.collection.name)}?from=${encodeURIComponent(slug)}` }, 'Start a copy');
    const take = slug && o.preview && !data && el('a', { href: `/cms/export/${encodeURIComponent(o.collection.name)}/${encodeURIComponent(slug)}` }, 'Download a copy');
    const menu = (more.length || copy || take) && el('details', { class: 'cms-more' }, el('summary', {}, 'More'), el('div', {}, ...(copy ? [copy] : []), ...(take ? [take] : []), ...more.map(button)));
    if (menu) menu.addEventListener('keydown', e => { if (e.key === 'Escape' && menu.open) { e.preventDefault(); menu.open = false; menu.querySelector('summary').focus(); } });
    moves.replaceChildren(...(o.address ? [el('a', { href: o.address }, 'View')] : []), ...list.filter(a => !MORE.includes(a)).map(button), ...(menu ? [menu] : []));
  }
  /** Taking it off the site: say first what would point at nothing. Not knowing is no reason to stop. */
  async function usedFirst(a, b) {
    if (checking) return; checking = true; say('Looking for what uses it…');
    const found = (await o.uses().catch(() => [])).filter(u => u.onSite); checking = false; say('Not done yet');
    ask(ASKS[a], [MOVES[a], () => move(a)], ['Cancel', () => back(b)]);
    if (found.length) notice.firstChild.after(el('p', { id: 'cms-found' }, `${found.length === 1 ? 'One thing' : `${found.length} things`} on the site ${found.length === 1 ? 'uses' : 'use'} it, and would show nothing there, or a link that goes nowhere:`), usedList(found.slice(0, 10)));
    const no = [...notice.querySelectorAll('button')].at(-1); if (found.length) no.setAttribute('aria-describedby', 'cms-found'); no.focus();
  }
  const usedList = list => el('ul', {}, ...list.map(u => el('li', {}, el('a', { href: `/cms/edit/${encodeURIComponent(u.collection)}/${encodeURIComponent(u.slug)}` }, u.title), ' ', el('span', {}, `(${u.how.join(', ')})`))));
  if (o.uses && slug) {
    const said = el('div', {}), used = el('details', { class: 'cms-access cms-uses' }, el('summary', {}, 'What uses this'), said); let asked = false;
    used.addEventListener('toggle', async () => {
      if (!used.open || asked) return; asked = true; said.replaceChildren(el('p', { role: 'status' }, 'Looking…'));
      try { const found = await o.uses(); said.replaceChildren(found.length ? usedList(found) : el('p', {}, 'Nothing you can open names it or links to it.')); } catch (e) { asked = false; said.replaceChildren(el('p', { role: 'alert' }, e.message)); }
    });
    asides.append(used);
  }
  /** Before others see it: save, and point out what looks unfinished. It's the writer's call, and a check that fails is no reason to wait. */
  let checking = false;
  const merging = () => { if (!article?.mergeView?.isOpen) return false; say('Finish the merge first, or leave it.', 'cms-bad'); return true; };
  async function checked(action, b) {
    if (saving || checking || merging()) return;
    checking = true;
    try {
      if (unsaved() && !(await save())) return;
      let found = [];
      if (o.check) { say('Checking…'); try { found = await o.check(); } catch { /* go on without */ } }
      if (!found.length) { await move(action); return; }
      say('Not done yet');
      const again = [...moves.querySelectorAll('button')].find(x => x.textContent === MOVES[action]) ?? b;   // saving drew the buttons again
      ask(found.length === 1 ? 'One thing to look at first:' : `${found.length} things to look at first:`, [`${MOVES[action]} anyway`, () => move(action)], ['Go back to it', () => { back(again); seen = null; check(); }]);
      notice.firstChild.after(el('ul', { id: 'cms-found' }, ...found.map(f => el('li', {}, f))));
      const no = [...notice.querySelectorAll('button')].at(-1); no.setAttribute('aria-describedby', 'cms-found'); no.focus();
    } finally { checking = false; }
  }
  /** Put a question away, and the keyboard back where it was asked from. */
  function back(b) { notice.hidden = true; (b.closest('details')?.querySelector('summary') ?? b).focus(); }
  /** Sending work back: say why, if there's something to say. */
  function askWhy(b) {
    const why = el('textarea', { rows: 3, id: 'cms-why', maxlength: 2000 });
    ask('Send this back to be worked on?', [MOVES.return, () => move('return', why.value)], ['Cancel', () => back(b)]);
    notice.firstChild.after(el('div', { class: 'cms-why' }, el('label', { for: 'cms-why' }, 'What should change? (optional)'), why)); why.focus();
  }
  /** The page in the site's design. It shows what's saved, so save first. */
  async function look(e) {
    if (whole() === base) return;
    e.preventDefault();
    const at = previewAt(), page = open('', '_blank');   // opened now, or the browser would block it as a pop-up
    if (await save()) { if (page) page.location = at; else location.href = at; } else page?.close();
  }
  const previewAt = () => `/cms/preview/${encodeURIComponent(o.collection.name)}/${encodeURIComponent(slug)}`;
  async function move(action, note) {
    if (saving || merging()) return;
    if (action !== 'discard' && noteBox.value.trim()) { notice.hidden = true; notes.open = true; say('Add the note you\'ve started, or clear it, then try again.', 'cms-bad'); noteBox.focus(); return; }   // the page opens again after this
    if (unsaved() && action !== 'discard' && !(await save())) return;   // what's published is what's on the screen
    say(`${MOVES[action]}…`);
    const sent = base;
    try {
      const r = await o.act(action, sha, note), on = () => { base = whole(); noteBox.value = ''; api.close(); o.moved(action, r); };
      if (action === 'discard') { if (!offered) store.set(null); on(); return; }
      // Typed while that was on its way: it's offered back when the page opens again, unless this browser won't keep it.
      if (whole() === sent || store.set({ ...copyNow(), ...(r?.text === sent && { sha: r.sha }) })) { on(); return; }
      say(DONE[action] ?? 'Done'); ask('That\'s done. You\'ve typed more since, and this browser won\'t keep it, so copy it before going on.', ['Copy my text', copyText], ['Go on without it', on]); notice.querySelector('button').focus();
    } catch (e) {
      const why = notice.hidden ? null : notice.querySelector('#cms-why');
      if (why?.value.trim()) { say(`Not done. ${e.message}`, 'cms-bad'); why.focus(); return; }   // what they wrote stays where it is
      say('Not done', 'cms-bad'); ask(e.message, ['Reload', () => location.reload()], ['Close', () => { notice.hidden = true; heading.focus(); }]);
    }
  }
  const historyAt = () => `/cms/history/${encodeURIComponent(o.collection.name)}/${encodeURIComponent(slug)}`;
  // File, then Versions… in the text's own menu: the entry's history, in a new tab, so what's being written stays open here.
  const openHistory = () => { if (slug) open(historyAt(), '_blank', 'noopener'); else say('Save it first. Its history starts with its first save.'); };
  const previewLink = () => { const a = el('a', { href: previewAt(), target: '_blank' }, 'Preview'); a.addEventListener('click', look); return a; };
  const showPr = () => prLink.replaceChildren(...(slug && o.preview ? [previewLink()] : []), ...(slug ? [el('a', { href: historyAt() }, 'History')] : []), ...(pr ? [el('a', { href: pr.url, target: '_blank', rel: 'noopener' }, `${{ review: 'In review', ready: 'Approved' }[pr.stage] ?? 'Draft'} (#${pr.number})`)] : []));
  const ask = (message, ...actions) => { notice.replaceChildren(el('p', { role: 'alert' }, message), ...actions.map(([label, act]) => { const b = el('button', { type: 'button' }, label); b.addEventListener('click', act); return b; })); notice.hidden = false; };
  const whole = () => { if (panel) parts.frontMatter = panel.sync(); return joinFrontMatter({ frontMatter: parts.frontMatter, body: article ? article.text : parts.body }); };
  const leadName = () => ['title', 'name', 'label'].find(n => o.collection.fields.some(f => f.name === n));
  const values = () => (data ? readYaml : readFrontMatter)(parts.frontMatter).values;
  const titled = () => String(values()[leadName()] || slug);

  function draw(t) {
    panel = null; parts = split(t);
    const v = values();
    panel = drawDetails(host, { fields: fieldsFor(o.collection, o.site, v), frontMatter: parts.frontMatter, data, entries: o.site.entries, collection: o.collection.name, slug, images: o.editorOptions?.images, upload: o.upload,
      openAt: (c, s) => (o.site.collections?.some(x => x.name === c) ? `/cms/edit/${encodeURIComponent(c)}/${encodeURIComponent(s)}` : null),
      write: mayEdit && o.draft && ((at, x) => o.draft.mountEditor(at, { ...o.editorOptions, ...x, storageKey: null })),
      change(fm) { parts.frontMatter = fm; if (isNew && !slugTouched && !slug) address.value = slugFrom(String(values()[leadName()] ?? '')); showFold(); check(); } });
    if (data) return;
    fold.replaceChildren(foldSummary, panel.rows); host.append(fold); showFold();
    if (!mayEdit) { const a = el('article', { class: 'di-article ' + (o.editorOptions?.previewClass ?? '') }); a.innerHTML = o.draft.renderArticle(parts.body, o.editorOptions).html; text.classList.add('di-editor', 'cms-read'); text.replaceChildren(a); return; }
    if (article) { if (article.text !== parts.body) article.text = parts.body; return; }
    article = o.draft.mountEditor(text, { ...o.editorOptions, file: { ...o.editorOptions?.file, save: false, settings: false, ...(!o.versions && { versions: openHistory }) }, ...(o.versions && { versions: o.versions }), label: 'Text', text: parts.body, bodyOnly: true, storageKey: null,
      zones: zonesOf, zoneLabel, merge: { onExtraItem: (id, chosen) => { taken[id] = chosen; return { chosen, resolved: true }; } } });
    arrivals.changed(parts.body);
    article.on?.('change', ({ text: now }) => { arrivals.changed(now); check(); }); article.on?.('provenance', p => { arrivals.add(p); seen = null; check(); });   // it comes after its change, so keep the text again with this
  }

  /** A part's readers in words, as zonesOf() names them: "only members, studio", "all but members", or "unclear". null is the rest: whoever may read the entry. */
  const zoneLabel = name => { if (name === null) { const v = values().visibility; return !v || v === 'public' ? 'everyone' : 'everyone who may read the entry'; } const m = /^(only|all but) (.+)$/.exec(name); return m ? `${m[1] === 'only' ? 'only' : 'everyone except'} ${m[2].split(', ').map(g => o.site.groups.find(x => x.slug === g)?.label ?? g).join(' and ')}` : 'unclear, as its marks are broken'; };
  let taken = {};   // whose side was chosen for each field we both changed

  // The text says when it changes, but the longer fields' own editors don't yet pass that on. So look once a second too; reading it is cheap.
  let seen = null;
  const arrivedIn = () => (article ? arrivals.arrived(article.text) : []);
  function check() {
    if (!mayEdit) return;
    if (saving) { const now = whole(); if (now !== seen && now !== base) { seen = now; store.set(copyNow()); } return; }   // a save can take long, or never end
    showPictures();
    const now = whole(); if (now === seen) return;
    seen = now;
    if (joining && now === joining.mine && now !== joining.both) { joining = null; notice.hidden = true; showApart(); }   // undone, in the text's own way
    if (now === base) { store.set(null); say(joining ? 'Not saved yet' : sha ? 'Saved' : ''); return; }
    say(store.set(copyNow()) ? 'Not saved yet (kept in this browser)' : 'Not saved yet');
  }
  const unsaved = () => whole() !== base || !!joining, timer = setInterval(check, 1000);

  const copyText = () => navigator.clipboard.writeText(whole()).then(() => say('Copied'), () => say('This browser didn\'t allow copying.', 'cms-bad'));
  let inAddress = false, failed = false, sure = null;
  async function save() {
    if (saving || !mayEdit) return false;
    if (merging()) return false;
    if (offered) { say('First restore or discard your earlier work.', 'cms-bad'); offer.querySelector('button').focus(); return false; }
    const now = whole(); if (now !== seen) check();
    // What's saved now is said to have the site's changes, and publishing it replaces them. So they have to be there, or the writer has to mean it.
    if (joining && sure !== now && undone(joining.mine, joining.both, now, { data })) {
      ask('Some of what came in from the site has been changed or taken out since. Saved like this, that\'s how it will be published.', ['Save it like this', () => { sure = now; notice.hidden = true; save(); }], ['Not yet', () => { notice.hidden = true; heading.focus(); }]);
      say('Not saved yet'); notice.querySelector('button').focus(); return false;
    }
    if (now === base && sha && !joining) { say('Nothing has changed since the last save.'); return true; }
    const problems = checkDetails(fieldsFor(o.collection, o.site, values()), values(), (data ? readYaml : readFrontMatter)(parts.frontMatter).editable);
    if (fold && problems.some(p => panel.rows.querySelector(`[data-name="${CSS.escape(p.name)}"]`))) fold.open = true;
    panel.show(problems);
    if (problems.length) { say(problems.length === 1 ? problems[0].message : `${problems.length} fields need fixing.`, 'cms-bad'); return false; }
    if (isNew && !slug) {
      const wanted = address.value.trim(), taken = (o.site.entries[o.collection.name] ?? []).some(e => e.slug === wanted);
      const wrong = !wanted ? 'Give it an address.' : slugFrom(wanted) !== wanted ? 'Use small letters, numbers, and single hyphens.' : taken ? 'Another entry has this address.' : '';
      addressError.textContent = wrong; addressError.hidden = !wrong;
      if (wrong) { say(wrong, 'cms-bad'); address.focus(); return false; }
    }
    saving = true; saveButton.setAttribute('aria-disabled', 'true'); say('Saving…');
    const to = slug || address.value.trim();
    try {
      let r;
      try { r = await o.save(now, sha, to, arrivedIn(), [...used.keys()], ...(joining ? [joining.sha] : [])); }
      catch (e) {
        // An earlier try may have worked, and only its answer been lost. Then what's saved is what was sent.
        const there = e.conflict && await o.newer?.(to).catch(x => (x.code === 'not-found' ? 'gone' : null));
        if (there?.text !== now || there.trashed || !there.mayEdit || (joining && there.apart)) throw Object.assign(e, { newer: there });
        r = there;
      }
      if (typeof r?.sha !== 'string') throw new Error('The site\'s answer didn\'t arrive whole, so it isn\'t certain this was saved. Your work is still here; save again.');
      store.set(null); slug = to; sha = r.sha; pr = r.pr; base = r.text ?? now; apart = r.apart !== undefined ? r.apart : joining ? null : apart; joining = null; showApart(); suggested = suggested.filter(s => !used.has(s.id)); used.clear(); showSuggested(); conflict = false; notice.hidden = true;
      if (address) address.readOnly = true;
      if (r.renamed) { let t = whole(); for (const [from, to_] of Object.entries(r.renamed)) t = o.pictures?.swap ? o.pictures.swap(t, from, to_) : t.replaceAll(from, to_); draw(t); }   // and anything typed meanwhile stays
      store.set(null); actions = r.actions ?? actions; if (o.note) { o.mayNote = true; showNotes(r.created ? [] : noted, true); } showPr(); showMoves(); showHeading(); say('Saved'); o.saved?.(slug);
      if (o.versions && article?.saveVersion && (r.text ?? now) === whole()) article.saveVersion().catch(() => {});   // the save itself is done, and the text's own status line says if this wasn't
      return true;
    } catch (e) {
      say('Not saved', 'cms-bad');
      if (!slug && (e.conflict || e.code === 'not-found')) { addressError.textContent = 'Another entry has this address. Choose another, then save again.'; addressError.hidden = false; notice.hidden = true; inAddress = true; address.focus(); return false; }
      conflict = !!e.conflict;
      if (e.newer === 'gone') {
        ask('Someone set this draft aside while you were writing, so there\'s nothing to save this over. Your text is still here.', ['Copy my text', copyText], ...(o.collection.create ? [[`Start a new ${o.collection.one.toLowerCase()} with it`, () => {
          if (!keeping.set('', { ...copyNow(), sha: null, address: slug, typed: true })) { say('This browser won\'t keep it. Copy it instead.', 'cms-bad'); return; }
          store.set(null); api.close(); location.href = `/cms/new/${encodeURIComponent(o.collection.name)}`; }]] : []));
        return false;
      }
      if (conflict && joining && e.newer?.sha === sha && e.newer.apart) {   // the site moved again. What's here has its last version already, so only the rest is left to bring in
        apart = { ...e.newer.apart, had: joining }; joining = null; conflict = false; failed = true; notice.hidden = true; showApart(`${e.message} Your text is still here. Bring them together once more, then save.`); strayed.querySelector('button').focus(); return false;
      }
      if (conflict && joining && e.newer?.sha === sha) {   // it's as it was before, on the site, so there's nothing to take in
        const { mine, both } = joining, out = combine(both, whole(), mine, { data }).text, on = { ...here(), joining: null, apart: null }; conflict = false; failed = true;
        ask(`The site has gone back to how it was when this draft was started, so there's nothing to bring in now. ${out === null ? 'What came in is mixed with your changes: look for it, and take it out if it shouldn\'t be here.' : 'What came in is still in your text.'}`,
          ...(out === null ? [] : [['Take it out again', () => { notice.hidden = true; settle(out, on); heading.focus(); }]]), ['Keep it', () => { notice.hidden = true; settle(whole(), on); heading.focus(); }]);
        return false;
      }
      const newer = conflict && e.newer, both = newer?.mayEdit && !newer.trashed && newer.sha !== sha ? combine(base, whole(), newer.text, { data }) : null;
      if (conflict) ask(`${e.message} ${both?.text != null ? 'Your changes and theirs are in different places, so they can go together.' : `${both ? `${clashing(both.clash)} ` : ''}${settles(newer, both) ? 'You can settle it here, side by side.' : 'Copy your text, load the newer version, and put your changes in again.'}`}`, ...(both?.text != null ? [['Put both together', () => together(newer)]] : settles(newer, both) ? [['Settle it side by side', () => sideBySide(newer, both)]] : []), ['Copy my text', copyText], ['See what changed', () => open(historyAt(), '_blank', 'noopener')], ['Load the newer version', () => { if (!store.set(copyNow())) { say('This browser won\'t keep your text, so copy it first. Then reload this page.', 'cms-bad'); return; } api.close(); location.reload(); }]);
      else ask(e.message);
      return false;
    } finally { saving = false; seen = null; saveButton.removeAttribute('aria-disabled'); check(); if (conflict || inAddress || !notice.hidden || failed) say('Not saved', 'cms-bad'); failed = false; inAddress = false; }
  }

  const named = names => { const l = names.map(n => `“${o.collection.fields.find(f => f.name === n)?.label ?? n}”`); return l.length > 1 ? `${l.slice(0, -1).join(', ')}${l.length > 2 ? ',' : ''} and ${l.at(-1)}` : l[0]; };
  /** Why the two can't be put together. */
  const clashing = c => [c.fields.includes('visibility') && 'Who can read it was changed, so the two can\'t be put together for you.', c.fields.some(n => n !== 'visibility') && `You both changed ${named(c.fields.filter(n => n !== 'visibility'))}.`,
    c.text && 'You both changed the same place in the text, or it isn\'t certain that you didn\'t.', c.unsure && !c.fields.length && 'Some of its fields can\'t be compared here.'].filter(Boolean).join(' ');
  /**
   * Whether the text's own side-by-side view can settle it. Not when who can read it changed, or its fields can't be compared: that's never
   * done from here.
   */
  function settles(newer, both, began = base) {
    return !!both && both.text === null && !!article?.openMerge && !both.clash.unsure && !both.clash.fields.includes('visibility') && ![began, newer.text].some(t => t.includes('\r'));
  }
  /** The two, side by side, for the writer to decide. Their text here changes only when they accept, and nothing is saved until they save. */
  async function sideBySide(newer, both, began = base, onto = standsOn(newer), again = () => { notice.hidden = false; seen = null; say('Not saved', 'cms-bad'); notice.querySelector('button')?.focus(); }) {
    if (saving || article.mergeView?.isOpen) return;
    const mine = whole(), was = here(), now = readFrontMatter(split(mine).frontMatter).values, then = readFrontMatter(split(newer.text).frontMatter).values;
    const says = v => { const s = v === undefined || v === '' || v === null ? 'nothing' : Array.isArray(v) ? v.join(', ') || 'nothing' : v === true ? 'yes' : v === false ? 'no' : String(v); return s.length > 80 ? s.slice(0, 79) + '…' : s; };
    notice.hidden = strayed.hidden = true; taken = {}; say('Settling two versions');
    const r = await article.openMerge({ base: split(began).body, theirs: split(newer.text).body, label: onto.joining ? 'the site\'s version' : 'the version saved since', extraItems: both.clash.fields.map(n => ({ id: n, title: `You both changed ${named([n])}`, choices: [{ id: 'mine', label: `Yours: ${says(now[n])}` }, { id: 'theirs', label: `Theirs: ${says(then[n])}` }] })) });
    if (!r?.accepted) { again(); return; }
    // A field may have been changed here since they chose. Then it's what the writer has just typed that counts, and it's said.
    const after = joinFrontMatter({ frontMatter: split(whole()).frontMatter, body: split(mine).body }), typed = readFrontMatter(parts.frontMatter).values;
    const since = both.clash.fields.filter(n => JSON.stringify(typed[n]) !== JSON.stringify(now[n])); for (const n of since) taken[n] = 'mine';
    let f = combineFields(split(began).frontMatter, parts.frontMatter, split(newer.text).frontMatter, false, taken); let late = f.clash.filter(n => n !== 'visibility');
    if (!f.unsure && late.length === f.clash.length && late.length) f = combineFields(split(began).frontMatter, parts.frontMatter, split(newer.text).frontMatter, false, { ...taken, ...Object.fromEntries(late.map(n => [n, 'mine'])) });
    if (f.text === undefined) { article.text = split(mine).body; ask(`They can't go together now. ${clashing({ fields: f.clash, unsure: f.unsure })} Your text is as it was.`); showApart(); heading.focus(); return; }
    const settled = joinFrontMatter({ frontMatter: f.text, body: article.text }); late = [...new Set([...late, ...since])];
    settle(settled, taking(onto, after));
    offerBack(`It's settled, and not saved yet.${late.length ? ` You both changed ${named(late)}: yours is here.` : ''} Look it over, then save.`, settled, after, was);
  }
  /** Put a text here, on top of the version it now stands on. */
  const settle = (text, to) => { ({ sha, base, pr, actions, apart, joining = null } = to); draw(text); if (joining) joining.both ??= whole(); showApart(); if (article) arrivals.changed(article.text); seen = null; conflict = false; showPr(); showMoves(); check(); };
  function offerBack(message, now, mine, was) {
    ask(message, ['See what they changed', () => open(historyAt(), '_blank', 'noopener')],
      ['Undo', () => { if (saving) return; if (whole() !== now) { say('You\'ve changed it since, so this can\'t be undone.', 'cms-bad'); return; } notice.hidden = true; settle(mine, was); heading.focus(); }]);
    notice.querySelector('button').focus();
  }
  /** Keep what the text was before the site's changes came in, to know later whether they're still there. */
  const taking = (onto, mine) => (onto.joining ? { ...onto, joining: { ...onto.joining, mine } } : onto);
  const here = () => ({ sha, base, pr, actions, apart, joining }), standsOn = newer => ({ sha: newer.sha, base: newer.text, pr: newer.pr, actions: newer.actions ?? actions, apart: newer.apart ?? null });
  /** The site's version was changed outside this draft since it began, on GitHub or by a change to many entries. It can't be published until it has both. */
  function showApart(why = '') {
    strayed.hidden = !apart || !!joining || !mayEdit; if (strayed.hidden) return;
    const button = (label, act) => { const b = el('button', { type: 'button' }, label); b.addEventListener('click', act); return b; };
    strayed.replaceChildren(el('p', { role: why ? 'alert' : null }, why || 'This has changed on the site since this draft was started. It can\'t be published until the draft has those changes too.'),
      button('Bring them together', bringIn), button('See what changed', () => open(historyAt(), '_blank', 'noopener')));
  }
  function bringIn() {
    if (saving || article?.mergeView?.isOpen) return;
    if (offered) { say('First restore or discard your earlier work.', 'cms-bad'); offer.querySelector('button').focus(); return; }
    // If the text still has all of an earlier version of the site's, only what's changed there since is left to bring in.
    const { had } = apart, began = had && !undone(had.mine, had.both, whole(), { data }) ? had.text : apart.base;
    const both = combine(began, whole(), apart.text, { data }), onto = { ...here(), joining: apart }, again = () => { showApart(); seen = null; check(); strayed.querySelector('button').focus(); };
    if (both.text !== null) together(apart, began, onto);
    else if (settles(apart, both, began)) sideBySide(apart, both, began, onto, again);
    else { showApart(`${clashing(both.clash).replaceAll('You both changed', 'Both changed').replace('that you didn\'t', 'that they didn\'t')} Copy your changes, discard this draft, and make them again on what's on the site now.`); strayed.querySelector('button').focus(); }
  }
  /** Theirs and mine as one text, on top of what's saved now. Nothing is saved until the writer has looked, and does it. */
  function together(newer, began = base, onto = standsOn(newer)) {
    if (saving) return;
    const mine = whole(), was = here(), r = combine(began, mine, newer.text, { data }); if (r.text === null) { ask(`They can't go together now. ${clashing(r.clash)}`); return; }
    settle(r.text, taking(onto, mine));
    const what = [r.theirs.fields.length && named(r.theirs.fields), r.theirs.places && `the text, in ${r.theirs.places === 1 ? 'one place' : `${r.theirs.places} places`}`].filter(Boolean).join(', and ');
    offerBack(`Both are here now, and not saved yet. ${onto.joining ? 'On the site, someone' : 'They'} changed ${what || 'nothing you hadn\'t'}. Look it over, then save.`, r.text, mine, was);
  }

  /** Writing of theirs that never got saved, from another computer perhaps: point to it, once, and leave the choice to them. */
  async function later() {
    const seenKey = key() + ':later'; let top, v;
    try { top = (await o.versions.list({ limit: 1 })).items[0]; if (!top || (top.kind === 'saved' && !top.name) || storage?.getItem(seenKey) === top.id) return; v = await o.versions.read(top.id); } catch { return; }
    if (v.text === parts.body || whole() !== base || !notice.hidden) return;
    const done = () => { try { storage?.setItem(seenKey, top.id); } catch { /* it's offered again next time */ } notice.hidden = true; };
    ask(`You wrote something here on ${new Date(top.at).toLocaleString()} that isn't what's saved now. It's kept in Versions.`, ['Look at it', () => { done(); article.openVersions(); }], ['Leave it', () => { done(); heading.focus(); }]);
  }

  /** Work of theirs kept in this browser, from this tab before it was closed or from another. One at a time, each until it's answered; other questions have a place of their own. */
  const offer = el('div', { class: 'cms-notice cms-offer' });
  function offerKept(all) {
    const [kept, ...rest] = all; offer.remove(); offered = !!kept; if (!kept) return;
    if (kept.text === base) { keeping.drop(kept.key); offerKept(rest); return; }
    const when = new Date(kept.at).toLocaleString(), button = (label, act) => { const b = el('button', { type: 'button' }, label); b.addEventListener('click', act); return b; };
    offer.replaceChildren(el('p', { role: 'alert' }, kept.sha === sha ? `You have unsaved work here from ${when}.` : `You have unsaved work here from ${when}, and this entry has been saved since. Restoring yours and saving will replace what's here now.`, rest.length ? ` There ${rest.length === 1 ? 'is an older copy' : `are ${rest.length} older copies`} too.` : null),
      button('Restore it', () => {
        if (saving) return;
        // What's been typed here meanwhile isn't thrown away: it's kept, and offered in its turn.
        if (whole() !== base && !keptWork(storage, o.site.me.person.id, o.collection.name).set(slug, copyNow())) { say('You\'ve typed something here since. Copy it first, as this browser won\'t keep it.', 'cms-bad'); return; }
        arrivals.load(kept.arrived); for (const s of suggested) if (Array.isArray(kept.used) && kept.used.includes(s.id)) used.set(s.id, null);
        draw(kept.text); joining = null; showApart(); showSuggested();
        if (address) { slugTouched = !!kept.typed; address.value = kept.typed ? String(kept.address ?? '') : slugFrom(String(values()[leadName()] ?? '')); }
        seen = null; offered = false; check(); if (store.set(copyNow())) keeping.drop(kept.key); offer.remove(); heading.focus();   // any older ones are offered next time
      }), button('Discard it', () => { keeping.drop(kept.key); offerKept(rest); seen = null; check(); (offered ? offer.querySelector('button') : heading).focus(); }));
    notice.before(offer);
  }

  const onKey = e => { if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } };
  const onLeave = e => { if (mayEdit && (unsaved() || article?.mergeView?.isOpen)) { check(); e.preventDefault(); } else if (noteBox.value.trim() || notice.querySelector('#cms-why')?.value.trim()) e.preventDefault(); };
  const api = { get text() { return whole(); }, get dirty() { return unsaved(); }, get title() { return titled(); }, save,
    close() { clearInterval(timer); removeEventListener('beforeunload', onLeave); document.removeEventListener('keydown', onKey); } };

  if (saveButton) saveButton.before(moves); else bar.append(moves);
  draw(base); showSuggested(); showHeading(); showPictures(); showPr(); showMoves(); showNotes(o.notes ?? [], o.mayNote); showApart();
  if (mayEdit) {
    saveButton.addEventListener('click', save); document.addEventListener('keydown', onKey); addEventListener('beforeunload', onLeave);
    if (address && values()[leadName()]) address.value = slugFrom(String(values()[leadName()]));   // a copy has a title already
    if (address) address.addEventListener('input', () => { slugTouched = true; addressError.hidden = true; seen = null; check(); });
    offerKept(keeping.all(slug));
    if (!offered && o.versions && article?.openVersions) later();
  } else say(o.trashed ? 'In the trash. Take it out to change it.' : 'You can read this, but not change it.');
  // The page opened again after a move: say how it went, and start the keyboard at the top, which reads it out.
  if (Object.hasOwn(DONE, o.did ?? '')) {
    say(o.did === 'publish' && readDate(values()[o.collection.dates ?? 'published']) > Date.now() ? 'Scheduled' : DONE[o.did]); seen = whole();
    status.id = 'cms-status'; heading.setAttribute('aria-describedby', 'cms-status'); if (notice.hidden) heading.focus();
  } else if (o.toSuggestions && suggested.length) { asked.open = true; if (notice.hidden) askedSummary.focus(); }
  return api;
}
