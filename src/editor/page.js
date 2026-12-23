/* cms.inator: the page at /cms/edit/<collection>/<slug> and /cms/new/<collection>. Fetches the entry, and draws the
   editor. What only this site knows (how it renders Markdown, its images, the works it cites) comes from its own
   module, /cms/host.js, if it has one:
     export const options = { render, previewClass, images, blocks, citations, math }   for draft.inator's mountEditor
     export const scripts = ['/cms/app/draft/blocks/citation.js']      loaded first, in this order
     export const works = [{ id, note, title, reference, url }]        what public pages show for a citation */
import { mountEditor, renderArticle } from '../draft/editor/editor.js';
import { mountEntry, newEntry } from './entry.js';
import { ask } from './ask.js';
import { readyPicture } from './pictures.js';
import { picturesIn } from '../content/pictures.js';

const root = document.querySelector('#cms'), { collection: name, slug } = root.dataset;
const stop = message => { const p = document.createElement('p'), a = document.createElement('a'); p.setAttribute('role', 'alert'); p.textContent = message + ' '; a.href = '/cms/'; a.textContent = 'All content'; p.append(a); p.className = 'cms-stop'; root.replaceChildren(p); };

const load = src => new Promise((done, fail) => { const s = document.createElement('script'); s.src = src; s.onload = done; s.onerror = () => fail(new Error(`${src} didn't load.`)); document.head.append(s); });

try {
  const at = s => `/cms/api/entry/${encodeURIComponent(name)}/${encodeURIComponent(s)}`;
  const site = await ask('/cms/api/site'), collection = site.collections.find(c => c.name === name);
  if (!collection) throw new Error('There\'s no such collection.');
  const { me } = site;
  if (!me.person.name) throw new Error('Add your name on your account page first, so your edits carry it.');
  if (!slug && !me.may.includes('edit-others') && !me.person.entry) throw new Error('Ask an admin to link your account to your page first, so new entries can have you as their author.');
  if (!slug && !collection.create) throw new Error(`You can't add new entries to ${collection.label}.`);
  const entry = slug ? await ask(at(slug)) : { text: newEntry(collection, me), sha: null, mayEdit: true, pr: null };
  const host = await fetch('/cms/host.js', { method: 'HEAD' }).then(r => r.ok) ? await import('/cms/host.js') : {};
  for (const src of host.scripts ?? []) await load(src);
  root.replaceChildren();

  // New pictures wait here, under the names the text has for them, until a save sends the ones the text uses.
  const forms = window.DraftForms, waiting = new Map(), images = [...(site.media?.pictures ?? []), ...(host.options?.images ?? [])], folder = site.media?.address;
  const arrived = (path, file) => { waiting.set(path, file); if (!images.some(i => i.path === path)) images.push({ label: file.name, path, url: forms.assets[path] }); };
  const upload = folder && (file => {
    const clean = file.name.replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '') || 'picture', path = `${folder}/${waiting.has(`${folder}/${clean}`) ? `${waiting.size}-${clean}` : clean}`;
    forms.assets[path] = URL.createObjectURL(file); forms.imageSources.push({ label: file.name, path }); arrived(path, file);
    return path;
  });
  async function save(text, sha, to) {
    const mine = folder ? picturesIn(text, folder).filter(p => waiting.has(p)) : [], pictures = [];
    for (const path of mine) pictures.push({ path, data: await readyPicture(waiting.get(path)) });
    const r = await ask(at(to), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, sha, ...(pictures.length && { pictures }) }) });
    for (const [from, lasting] of Object.entries(r.renamed ?? {})) {
      const url = forms.assets[from], named = i => i.path === from;
      forms.assets[lasting] = url; waiting.delete(from);
      for (const list of [images, forms.imageSources]) { const i = list.find(named); if (i) Object.assign(i, { path: lasting }, 'url' in i && { url }); }
    }
    return r;
  }
  mountEntry(root, { ...entry, collection, slug, site, draft: { mountEditor, renderArticle }, editorOptions: { openFiles: true, ...host.options, images, ...(folder && { publicFolder: folder }) }, storage: localStorage, save, upload,
    note: site.notes && (text => ask(`${at(decodeURIComponent(location.pathname.split('/').pop()))}/note`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) })),
    preview: entry.preview ?? collection.preview,
    act: (action, sha, note) => ask(`${at(decodeURIComponent(location.pathname.split('/').pop()))}/act`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, sha, note }) }),
    moved: (action, r) => { if (r.gone) location.href = `/cms/content/${name}`; else location.reload(); },
    saved: to => { if (!slug) history.replaceState(null, '', `/cms/edit/${name}/${encodeURIComponent(to)}`); } });
  // The editor sets this for itself as it opens, so ours goes on after it, and passes the news along.
  const theirs = forms.onUpload; forms.onUpload = (path, file) => { arrived(path, file); theirs?.(path, file); };
  document.title = `${slug || 'New ' + collection.one.toLowerCase()} · Editing`;
} catch (e) { stop(e.message); }
