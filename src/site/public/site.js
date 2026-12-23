// The public site's script: who's signed in, saving an article for later, a way to edit the page for those who can, and search.
import { copy, kept, saved, setKept, setSaved } from './saved.js';

const make = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

// Saved for later, in this browser. Restricted articles don't offer it, so their titles aren't left on a shared computer.
const title = document.body.dataset.save, head = title && document.querySelector('.head');
if (head) {
  const url = location.pathname, on = () => saved().some(a => a.url === url), button = make('button', { type: 'button', className: 'save' });
  const draw = () => { button.setAttribute('aria-pressed', on()); button.textContent = on() ? 'Saved for later' : 'Save for later'; };
  button.addEventListener('click', () => { const rest = saved().filter(a => a.url !== url); if (!setSaved(on() ? rest : [{ url, title }, ...rest])) button.textContent = 'This browser doesn\'t allow saving'; else draw(); });
  draw(); head.append(button);
}

// Keeping a reference: this article's own, or a work in a list of sources. Not on restricted pages, for the same reason.
if ('keep' in document.body.dataset) for (const ref of document.querySelectorAll('.ref')) {
  const words = ref.cloneNode(true); for (const a of words.querySelectorAll('a[href^="http"]')) a.textContent = a.href;
  const text = words.textContent.replace(/\s+/g, ' ').trim(), own = ref.closest('.cite-this'), bibtex = own?.querySelector('pre').textContent, from = location.pathname + (own ? '' : `#${ref.closest('[id]').id}`);
  const on = () => kept().some(c => c.text === text), button = make('button', { type: 'button', className: 'keep' });
  const draw = () => { button.setAttribute('aria-pressed', on()); button.textContent = on() ? 'Kept' : 'Keep'; button.setAttribute('aria-label', `${on() ? 'Kept' : 'Keep'}: ${text.slice(0, 80)}`); };
  button.addEventListener('click', () => { const rest = kept().filter(c => c.text !== text); if (!setKept(on() ? rest : [{ text, from, ...(bibtex && { bibtex }) }, ...rest])) button.textContent = 'This browser doesn\'t allow keeping'; else draw(); });
  draw();
  if (!own) { ref.after(' ', button); continue; }
  const said = make('span', { className: 'by' }), copying = (label, what) => { const b = make('button', { type: 'button', className: 'keep', textContent: label }); b.addEventListener('click', async () => { said.textContent = await copy(what) ? 'Copied.' : 'This browser doesn\'t allow copying. Select the text instead.'; }); return b; };
  said.setAttribute('role', 'status');
  ref.after(make('p', { className: 'keeping' }, copying('Copy', text), ' ', copying('Copy as BibTeX', bibtex), ' ', button, ' ', make('a', { href: '/you/reading/', textContent: 'What you\'ve kept' }), ' ', said));
}

const me = await fetch('/account/whoami').then(r => (r.ok ? r.json() : null)).catch(() => null);
if (me) {
  const link = document.querySelector('#account');
  link.href = '/you/'; link.textContent = me.person.name || 'Your account';
  if (me.may.includes('open-drafts')) {
    link.before(make('a', { href: '/cms/', textContent: 'Dashboard' }));
    const at = document.body.dataset.edit;
    if (at) document.querySelector('main').append(make('a', { className: 'edit', href: `/cms/edit/${at}`, textContent: 'Edit this page' }));
  }
  // A page may have a fuller version for a group this person is in. Which do is told only behind each group's gate, so the
  // page itself gives nothing away. Remembered for a few minutes, and forgotten with the tab.
  const key = `fuller:${me.person.id}:${me.gates}`, kept = (() => { try { const k = JSON.parse(sessionStorage.getItem(key)); return k?.until > Date.now() ? k.lists : null; } catch { return null; } })();
  const lists = kept ?? await Promise.all(me.gates.map(g => fetch(`${g}fuller.json`).then(r => (r.ok ? r.json() : null)).catch(() => null)));
  if (!kept) try { sessionStorage.setItem(key, JSON.stringify({ lists, until: Date.now() + 5 * 60_000 })); } catch { /* not kept, then */ }
  const more = lists.filter(l => l?.pages[location.pathname]);
  if (more.length) document.querySelector('.head, main > h1, main .about')?.append(make('p', { className: 'fuller' }, 'There\'s more of this for you: ', ...more.flatMap((l, i) => [...(i ? [', '] : []), make('a', { href: l.pages[location.pathname], textContent: `the version for ${l.label}` })]), '.'));
  if (me.groups.includes('members')) link.before(make('a', { href: '/members/', textContent: 'Members' }));
}

const form = document.querySelector('#search');
if (form) {
  const box = form.elements.q, found = document.querySelector('#found'), results = document.querySelector('#results');
  const flat = s => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase(), all = await fetch('/search.json').then(r => r.json());
  for (const e of all) Object.assign(e, { t: flat(e.title), w: flat(`${e.with} ${e.excerpt}`), b: flat(e.text) });
  const go = () => {
    const words = flat(box.value).split(/\s+/).filter(Boolean);
    const score = e => words.reduce((sum, w) => { const s = (e.t.includes(w) ? 8 : 0) + (e.w.includes(w) ? 3 : 0) + (e.b.includes(w) ? 1 : 0); return s && sum >= 0 ? sum + s : -1; }, 0);
    const hits = words.length ? all.map(e => [score(e), e]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]) : [];
    found.textContent = !words.length ? '' : hits.length === 1 ? '1 result' : `${hits.length} results`;
    results.replaceChildren(...hits.slice(0, 40).map(([, e]) => make('li', {}, make('div', {}, make('a', { href: e.url, textContent: e.title }), make('span', { className: 'by', textContent: ` ${{ articles: 'Article', tags: 'Tag', series: 'Series', people: 'Person', pages: 'Page' }[e.kind] ?? ''}` }), make('p', { textContent: e.excerpt })))));
    history.replaceState(null, '', box.value ? `?q=${encodeURIComponent(box.value)}` : location.pathname);
  };
  box.value = new URLSearchParams(location.search).get('q') ?? '';
  form.addEventListener('submit', e => { e.preventDefault(); go(); }); box.addEventListener('input', go); box.focus(); go();
}
