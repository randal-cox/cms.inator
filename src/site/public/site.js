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

/** Suggesting a change to this page, for anyone signed in. Select some words, or type them in. */
function suggesting(at, main, named) {
  let picked = '', asked = null;
  /** Words as they're compared: whatever their spacing and quote marks. */
  const plain = s => s.replace(/\s+/g, '').replace(/[‘’]/g, '\'').replace(/[“”]/g, '"');
  const area = (id, label, rows) => { const box = make('textarea', { id, rows, maxLength: 2000 }), name = make('label', { textContent: label }); name.htmlFor = id; return [box, make('p', {}, name, box)]; };
  const [quote, q] = area('suggest-quote', 'What it says now', 3), [text, t] = area('suggest-text', 'What it should say', 3), [why, w] = area('suggest-why', 'Why (optional)', 2);
  const said = make('p', {}), send = make('button', { textContent: 'Send' }), close = make('button', { type: 'button', textContent: 'Cancel' }), form = make('form', {}, q, t, w, make('p', { className: 'by', textContent: 'The people who can edit this page will see it, with your name.' }), said, make('p', { className: 'keeping' }, send, ' ', close));
  const title = make('h2', { id: 'suggest-title', textContent: 'Suggest an edit' }), box = make('dialog', { className: 'suggest' }, title, form); box.setAttribute('aria-labelledby', 'suggest-title'); said.setAttribute('role', 'alert'); quote.required = true;
  const nameless = make('p', {}, 'First ', make('a', { href: '/you/', textContent: 'add your name' }), ', so the people who can edit this page know who wrote. Then come back here.'), enough = make('button', { type: 'button', textContent: 'Close' });
  enough.addEventListener('click', () => box.close()); if (!named) box.append(nameless, enough);
  const start = words => { if (!named) { form.hidden = true; box.showModal(); return; } quote.value = text.value = words; why.value = said.textContent = ''; asked = null; form.hidden = false; box.querySelector('.sent')?.remove(); box.showModal(); (words ? text : quote).focus(); };
  const pill = make('button', { type: 'button', className: 'edit pick', textContent: 'Suggest an edit', hidden: true }), always = make('button', { type: 'button', className: 'save', textContent: 'Suggest an edit' });
  document.addEventListener('selectionchange', () => { if (box.open) return; const s = getSelection(), words = s.toString().trim(); pill.hidden = !words || words.length > 2000 || !main.contains(s.anchorNode) || !main.contains(s.focusNode); if (!pill.hidden) picked = words; });
  pill.addEventListener('pointerdown', e => e.preventDefault());   // or the words would no longer be selected
  pill.addEventListener('click', () => { pill.hidden = true; start(picked); }); always.addEventListener('click', () => start(''));
  quote.addEventListener('change', () => { if (!text.value) text.value = quote.value; });
  close.addEventListener('click', () => box.close());
  form.addEventListener('submit', async e => {
    e.preventDefault(); if (send.disabled) return;
    // Words that aren't here are no use to whoever gets this. It's asked once, since the page may have changed, or be shown in a way this can't tell.
    if (asked !== quote.value && !plain(main.textContent).includes(plain(quote.value))) { asked = quote.value; said.textContent = 'Those words aren\'t on this page as you\'ve written them. Check "What it says now", or press Send again to send it as it is.'; quote.focus(); return; }
    send.disabled = true; said.textContent = '';
    const r = await fetch(`/cms/api/entry/${at.split('/').map(encodeURIComponent).join('/')}/suggest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quote: quote.value, text: text.value, why: why.value }) }).then(async r => ({ ok: r.ok, ...await r.json() })).catch(() => ({ error: 'That didn\'t arrive. Check your connection, then try again.' }));
    send.disabled = false; if (!r.ok) { said.textContent = r.error; return; }
    const done = make('button', { type: 'button', textContent: 'Close' }); done.addEventListener('click', () => box.close());
    form.hidden = true; box.append(make('div', { className: 'sent' }, make('p', {}, 'Sent. Thank you. ', make('a', { href: '/you/suggestions/', textContent: 'See what becomes of it' }), '.'), done)); done.focus();
  });
  (main.querySelector('.prose') ?? main).append(make('p', { className: 'keeping' }, always)); document.body.append(pill, box);
}

const me = await fetch('/account/whoami').then(r => (r.ok ? r.json() : null)).catch(() => null);
if (me) {
  const link = document.querySelector('#account');
  link.href = '/you/'; link.textContent = me.person.name || 'Your account';
  const at = document.body.dataset.edit, main = document.querySelector('main');
  if (at) suggesting(at, main, !!me.person.name);
  if (me.may.includes('open-drafts')) {
    link.before(make('a', { href: '/cms/', textContent: 'Dashboard' }));
    if (at) main.append(make('a', { className: 'edit', href: `/cms/edit/${at}`, textContent: 'Edit this page' }));
  }
  // A page may have a fuller version for a group this person is in. Which do is told only behind each group's gate, so the
  // page itself gives nothing away. Remembered for a few minutes, and forgotten with the tab.
  const key = `fuller:${me.person.id}:${me.gates}`, kept = (() => { try { const k = JSON.parse(sessionStorage.getItem(key)); return k?.until > Date.now() ? k.lists : null; } catch { return null; } })();
  const lists = kept ?? await Promise.all(me.gates.map(g => fetch(`${g}fuller.json`).then(r => (r.ok ? r.json() : null)).catch(() => null)));
  if (!kept) try { sessionStorage.setItem(key, JSON.stringify({ lists, until: Date.now() + 5 * 60_000 })); } catch { /* not kept, then */ }
  const more = lists.filter(l => l?.pages[location.pathname]);
  if (more.length) document.querySelector('.head, main > h1, main .about')?.append(make('p', { className: 'fuller' }, 'There\'s more of this for you: ', ...more.flatMap((l, i) => [...(i ? [', '] : []), make('a', { href: l.pages[location.pathname], textContent: `the version for ${l.label}` })]), '.'));
  // The way into each private area this person can open, by its own name and address.
  const ways = me.gates.flatMap((href, i) => (lists[i]?.label ? [make('a', { href, textContent: lists[i].label })] : []));
  if (ways.length === 1) link.before(ways[0]);
  else if (ways.length) {
    const menu = make('details', { className: 'ways' }, make('summary', { textContent: 'Private areas' }), make('div', {}, ...ways)), shut = () => { menu.open = false; };
    link.before(menu);
    menu.addEventListener('keydown', e => { if (e.key === 'Escape' && menu.open) { shut(); menu.firstChild.focus(); } });
    document.addEventListener('pointerdown', e => { if (!menu.contains(e.target)) shut(); });
    menu.addEventListener('focusout', e => { if (e.relatedTarget && !menu.contains(e.relatedTarget)) shut(); });
  }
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
    results.replaceChildren(...hits.slice(0, 40).map(([, e]) => make('li', {}, make('div', {}, make('a', { href: e.url, textContent: e.title }), make('span', { className: 'by', textContent: ` ${{ articles: 'Article', tags: 'Tag', series: 'Series', people: 'Person', pages: 'Page', ...(e.of && { [e.kind]: e.of }) }[e.kind] ?? ''}` }), make('p', { textContent: e.excerpt })))));
    history.replaceState(null, '', box.value ? `?q=${encodeURIComponent(box.value)}` : location.pathname);
  };
  box.value = new URLSearchParams(location.search).get('q') ?? '';
  form.addEventListener('submit', e => { e.preventDefault(); go(); }); box.addEventListener('input', go); box.focus(); go();
}
