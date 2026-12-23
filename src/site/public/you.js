// The You page's two tabs that live in this browser: saved articles, and how the site looks. Nothing here is sent anywhere.
import { copy, kept, saved, setKept, setSaved } from './saved.js';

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

const refs = document.querySelector('#kept');
if (refs) {
  const note = document.querySelector('#kept-note'), tools = document.querySelector('#kept-tools'), button = id => document.querySelector(`#kept-${id}`), make = (tag, props) => Object.assign(document.createElement(tag), props);
  const sorted = () => kept().sort((a, b) => a.text.localeCompare(b.text)), plain = () => sorted().map(c => c.text).join('\n\n') + '\n', bib = () => sorted().filter(c => c.bibtex).map(c => c.bibtex).join('\n\n') + '\n';
  const draw = () => {
    const all = sorted(); tools.hidden = !all.length; button('bibtex').hidden = !all.some(c => c.bibtex); note.textContent = all.length ? '' : 'Nothing kept yet. Use "Keep" beside a source, or under "Cite this article".';
    refs.replaceChildren(...all.map(c => {
      const li = make('li', { className: 'row' }), words = make('span', { textContent: c.text + ' ' }), remove = make('button', { type: 'button', textContent: 'Remove' });
      words.append(make('a', { href: c.from, textContent: 'Where you found it' })); remove.setAttribute('aria-label', `Remove ${c.text.slice(0, 80)}`);
      remove.addEventListener('click', () => { setKept(kept().filter(x => x.text !== c.text)); draw(); note.textContent = 'Removed.'; (refs.querySelector('button') ?? document.querySelector('.tabs a')).focus(); });
      li.append(words, remove); return li;
    }));
  };
  const save = (name, text) => { const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })); make('a', { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 10_000); };
  button('copy').addEventListener('click', async () => { note.textContent = await copy(plain()) ? 'Copied.' : 'This browser doesn\'t allow copying. Download them instead.'; });
  button('text').addEventListener('click', () => save('references.txt', plain())); button('bibtex').addEventListener('click', () => save('references.bib', bib()));
  button('clear').addEventListener('click', () => { setKept([]); draw(); document.querySelector('.tabs [aria-current]').focus(); });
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
