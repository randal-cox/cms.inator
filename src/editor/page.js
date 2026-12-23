/* cms.inator: the page at /cms/edit/<collection>/<slug> and /cms/new/<collection>. Fetches the entry, and draws the
   editor. What only this site knows (how it renders Markdown, its images, the works it cites) comes from its own
   module, /cms/host.js, if it has one:
     export const options = { render, previewClass, images, blocks, citations, math }   for draft.inator's mountEditor
     export const scripts = ['/cms/works.js', '/cms/app/draft/blocks/citation.js']      loaded first, in this order */
import { mountEditor, renderArticle } from '../draft/editor/editor.js';
import { mountEntry, newEntry } from './entry.js';

const root = document.querySelector('#cms'), { collection: name, slug } = root.dataset;
const stop = message => { const p = document.createElement('p'), a = document.createElement('a'); p.setAttribute('role', 'alert'); p.textContent = message + ' '; a.href = '/cms/'; a.textContent = 'All content'; p.append(a); p.className = 'cms-stop'; root.replaceChildren(p); };

async function ask(path, options) {
  let r;
  try { r = await fetch(path, options); } catch { throw new Error('The site couldn\'t be reached. Your work is still here; try again in a moment.'); }
  const body = await r.json().catch(() => ({ error: `The site answered with an error (${r.status}).` }));
  if (r.status === 401) throw new Error('You\'ve been signed out. Sign in again in another tab, then come back and save.');
  if (!r.ok) throw Object.assign(new Error(body.error), { conflict: body.conflict === true });
  return body;
}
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
  mountEntry(root, { ...entry, collection, slug, site, draft: { mountEditor, renderArticle }, editorOptions: { openFiles: true, ...host.options }, storage: localStorage,
    save: (text, sha, to) => ask(at(to), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, sha }) }),
    saved: to => { if (!slug) history.replaceState(null, '', `/cms/edit/${name}/${encodeURIComponent(to)}`); } });
  document.title = `${slug || 'New ' + collection.one.toLowerCase()} · Editing`;
} catch (e) { stop(e.message); }
