// The You page's two tabs that live in this browser: saved articles, and how the site looks. Nothing here is sent anywhere.
import { saved, setSaved } from './saved.js';

const list = document.querySelector('#saved');
if (list) {
  const note = document.querySelector('#saved-note'), clear = document.querySelector('#saved-clear');
  const draw = () => {
    const all = saved(); clear.hidden = !all.length; note.textContent = all.length ? '' : 'Nothing saved yet. Use "Save for later" on any article.';
    list.replaceChildren(...all.map(a => {
      const li = document.createElement('li'), link = document.createElement('a'), remove = document.createElement('button');
      li.className = 'row'; link.href = a.url; link.textContent = a.title; remove.type = 'button'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${a.title}`);
      remove.addEventListener('click', () => { setSaved(saved().filter(x => x.url !== a.url)); draw(); note.textContent = `Removed ${a.title}.`; (list.querySelector('button') ?? document.querySelector('.tabs a')).focus(); });
      li.append(link, remove); return li;
    }));
  };
  clear.addEventListener('click', () => { setSaved([]); draw(); document.querySelector('.tabs [aria-current]').focus(); });
  draw();
}

const form = document.querySelector('#look');
if (form) {
  const root = document.documentElement;
  for (const i of form.elements) if (i.type === 'radio') i.checked = i.value === (root.dataset[i.name] ?? '');   // setting a group's value to '' checks nothing
  form.addEventListener('change', () => {
    const now = { look: form.elements.look.value, size: form.elements.size.value };
    for (const [k, v] of Object.entries(now)) if (v) root.dataset[k] = v; else delete root.dataset[k];
    try { localStorage.setItem('site:look', JSON.stringify(now)); } catch { /* it holds for this page, at least */ }
  });
}
