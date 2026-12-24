/* cms.inator: the page at /cms/edit/<collection>/<slug> and /cms/new/<collection>. Fetches the entry, and draws the
   editor. What only this site knows (how it renders Markdown, its images, the works it cites) comes from its own
   module, /cms/host.js, if it has one:
     export const options = { render, previewClass, images, blocks, citations, math }   for draft.inator's mountEditor
     export const scripts = ['/cms/app/draft/blocks/citation.js']      loaded first, in this order
     export const works = [{ id, note, title, reference, url }]        what public pages show for a citation */
import { mountEditor, renderArticle } from '../draft/editor/editor.js';
import { ownVersions } from './own-versions.js';
import { copyOf, mountEntry, newEntry } from './entry.js';
import { ask, askAs } from './ask.js';
import { keptWork } from './kept-work.js';
import { asStored, readyPicture } from './pictures.js';
import { cropPicture } from './crop.js';
import { picturesIn, swapPicture } from '../content/pictures.js';

const root = document.querySelector('#cms'), { collection: name, slug } = root.dataset;
const stop = (message, more = []) => { const p = document.createElement('p'), a = document.createElement('a'); p.setAttribute('role', 'alert'); p.textContent = message + ' '; a.href = '/cms/'; a.textContent = 'Dashboard'; p.append(a); p.className = 'cms-stop'; root.replaceChildren(p, ...more); };

/** The entry has gone, and this person had unsaved work on it in this browser: show it, to copy or start again from. */
const left = [];
function stranded(collection, me) {
  const keeping = keptWork(localStorage, me.person.id, name);
  for (const k of keeping.all(slug)) {
    const p = document.createElement('p'), box = document.createElement('textarea'), again = document.createElement('button');
    p.textContent = `What you hadn't saved, from ${new Date(k.at).toLocaleString()}, is still in this browser:`;
    box.value = k.text; box.readOnly = true; box.setAttribute('rows', '12'); box.setAttribute('aria-label', 'Your unsaved text');
    again.type = 'button'; again.textContent = `Start a new ${collection.one.toLowerCase()} with it`;
    again.addEventListener('click', () => { if (keeping.set('', { text: k.text, sha: null, at: k.at, address: slug, typed: true })) { keeping.drop(k.key); location.href = `/cms/new/${encodeURIComponent(name)}`; } });
    left.push(p, box, ...(collection.create ? [again] : []));
  }
}
const load = src => new Promise((done, fail) => { const s = document.createElement('script'); s.src = src; s.onload = done; s.onerror = () => fail(new Error(`${src} didn't load.`)); document.head.append(s); });

try {
  const at = s => `/cms/api/entry/${encodeURIComponent(name)}/${encodeURIComponent(s)}`;
  const site = await ask('/cms/api/site'), collection = site.collections.find(c => c.name === name);
  if (!collection) throw new Error('There\'s no such collection.');
  const { me } = site; askAs(me.person.id);
  if (!me.person.name) throw new Error('Add your name on your account page first, so your edits carry it.');
  if (!slug && !me.may.includes('edit-others') && !me.person.entry) throw new Error('Ask an admin to link your account to your page first, so new entries can have you as their author.');
  if (!slug && !collection.create) throw new Error(`You can't add new entries to ${collection.label}.`);
  const asked = new URLSearchParams(location.search), from = !slug && asked.get('from');
  const entry = slug ? await ask(at(slug)).catch(e => { if (e.code === 'not-found') stranded(collection, me); throw e; }) : { text: from ? copyOf(collection, (await ask(at(from))).text, me) : newEntry(collection, me, { on: asked.get('on') }), sha: null, mayEdit: true, pr: null };
  const host = await fetch('/cms/host.js', { method: 'HEAD' }).then(r => r.ok) ? await import('/cms/host.js') : {};
  for (const src of host.scripts ?? []) await load(src);
  root.replaceChildren();

  // New pictures wait here, under the names the text has for them, until a save sends the ones the text uses.
  const forms = window.DraftForms, waiting = new Map(), files = new Map(), images = [...(site.media?.pictures ?? []), ...(host.options?.images ?? [])], folder = site.media?.address;
  const arrived = (path, file) => { waiting.set(path, file); files.set(path, file); if (!images.some(i => i.path === path)) images.push({ label: file.name, path, url: forms.assets[path] }); };
  const upload = folder && (file => {
    const clean = file.name.replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '') || 'picture', free = n => { const p = `${folder}/${n < 2 ? clean : clean.replace(/(\.[^.]*)?$/, end => `__${n}${end}`)}`; return waiting.has(p) || forms.assets[p] ? free(n + 1) : p; }, path = free(1);
    forms.assets[path] = URL.createObjectURL(file); forms.imageSources.push({ label: file.name, path }); arrived(path, file);
    return path;
  });
  // Pictures cropped here: the original each came from, and how it was cut, so cutting it again starts from the original.
  const cuts = new Map(), found = path => images.find(i => i.path === path), called = path => path.replace(/^.*\//, '').replace(/-\d+x\d+-[0-9a-f]{16}(?=\.)/, '');
  const onSite = new Set((site.media?.pictures ?? []).filter(p => !p.draft).map(p => p.path));
  const pictures = folder && {
    /** The original's address. One that was only in a draft may have left it since, so that's sent again. */
    original(path) { const { from, source } = cuts.get(path); return onSite.has(from) || waiting.has(from) ? from : upload(source instanceof File ? source : asStored(source, called(from))); },
    swap: (text, from, to) => swapPicture(text, folder, from, to),
    used: text => picturesIn(text, folder).filter(p => forms.assets[p] || found(p)?.url).map(path => ({ path, label: found(path)?.label ?? called(path), url: forms.assets[path] ?? found(path).url, original: cuts.has(path), said: found(path)?.said })),
    async edit(path) {
      const last = cuts.get(path), from = last?.from ?? path;
      const source = last?.source ?? files.get(path) ?? await fetch(found(path)?.url ?? forms.assets[path]).then(r => (r.ok ? r.blob() : null), () => null);
      if (!source) throw new Error('This picture couldn\'t be opened. Try again in a moment.');
      const cut = await cropPicture({ source, name: called(from), turns: last?.turns, box: last?.box }); if (!cut) return null;
      const to = upload(cut.file); cuts.set(to, { from, source, turns: cut.turns, box: cut.box });
      return to;
    } };
  async function save(text, sha, to, arrived = [], used = [], joins = null) {
    const mine = folder ? picturesIn(text, folder).filter(p => waiting.has(p)) : [], pictures = [];
    for (const path of mine) pictures.push({ path, data: await readyPicture(waiting.get(path)) });
    const r = await ask(at(to), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, sha, ...(pictures.length && { pictures }), ...(arrived.length && { arrived }), ...(used.length && { used }), ...(joins && { joins }) }) });
    for (const [from, lasting] of Object.entries(r.renamed ?? {})) {
      const url = forms.assets[from], named = i => i.path === from;
      forms.assets[lasting] = url; files.set(lasting, files.get(from)); waiting.delete(from);   // the file stays at hand, as the page may not read it back from `url`
      if (cuts.has(from)) { cuts.set(lasting, cuts.get(from)); cuts.delete(from); }
      for (const c of cuts.values()) if (c.from === from) c.from = lasting;
      for (const list of [images, forms.imageSources]) { const i = list.find(named); if (i) Object.assign(i, { path: lasting }, 'url' in i && { url }); }
    }
    return r;
  }
  // What was done just before the page opened again, said once.
  const DID = 'cms:did', did = sessionStorage.getItem(DID); sessionStorage.removeItem(DID);
  const titlePage = () => { document.title = `${editor.title || 'New ' + collection.one.toLowerCase()} · Editing`; };
  // Each editor takes the news of an upload for itself as it opens. The page's own way of hearing it has to stay.
  const mountOne = (at, options) => { const was = forms.onUpload, e = mountEditor(at, options); if (was) forms.onUpload = was; return e; };
  let there = slug;   // its address, once it has one
  const versions = site.versions && collection.kind !== 'data' ? ownVersions({ ask, at: () => (there ? `${at(there)}/kept` : null) }) : null;
  const editor = mountEntry(root, { versions, ...entry, did, toSuggestions: location.hash === '#suggestions', collection, slug, site, draft: { mountEditor: mountOne, renderArticle }, editorOptions: { file: { export: false, print: false }, ...host.options, images, ...(folder && { publicFolder: folder }) }, storage: localStorage, save, newer: to => ask(at(to)), upload, pictures,
    note: site.notes && (text => ask(`${at(decodeURIComponent(location.pathname.split('/').pop()))}/note`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) })),
    decline: (id, reply) => ask(`${at(decodeURIComponent(location.pathname.split('/').pop()))}/decline`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, reply }) }),
    check: async () => (await ask(`${at(decodeURIComponent(location.pathname.split('/').pop()))}/check`)).found,
    uses: async () => (await ask(`${at(decodeURIComponent(location.pathname.split('/').pop()))}/uses`)).uses,
    preview: entry.preview ?? collection.preview,
    act: (action, sha, note) => ask(`${at(decodeURIComponent(location.pathname.split('/').pop()))}/act`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, sha, note }) }),
    moved: (action, r) => { if (r.gone) location.href = `/cms/content/${name}`; else { sessionStorage.setItem(DID, action); location.reload(); } },
    saved: to => { there = to; titlePage(); if (!slug) history.replaceState(null, '', `/cms/edit/${name}/${encodeURIComponent(to)}`); } });
  // The editor sets this for itself as it opens, so ours goes on after it, and passes the news along.
  const theirs = forms.onUpload; forms.onUpload = (path, file) => { arrived(path, file); theirs?.(path, file); };
  titlePage();
} catch (e) { stop(e.message, e.code === 'not-found' ? left : []); }
