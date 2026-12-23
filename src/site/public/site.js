// The public site's only script: who's signed in, a way to edit the page for those who can, and search.
const make = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

const me = await fetch('/account/whoami').then(r => (r.ok ? r.json() : null)).catch(() => null);
if (me) {
  const link = document.querySelector('#account');
  link.href = '/account'; link.textContent = me.person.name || 'Your account';
  if (me.may.includes('open-drafts')) {
    link.before(make('a', { href: '/cms/', textContent: 'Dashboard' }));
    const at = document.body.dataset.edit;
    if (at) document.querySelector('main').append(make('a', { className: 'edit', href: `/cms/edit/${at}`, textContent: 'Edit this page' }));
  }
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
    results.replaceChildren(...hits.slice(0, 40).map(([, e]) => make('li', {}, make('div', {}, make('a', { href: e.url, textContent: e.title }), make('span', { className: 'by', textContent: ` ${{ articles: 'Article', tags: 'Tag', people: 'Person', pages: 'Page' }[e.kind] ?? ''}` }), make('p', { textContent: e.excerpt })))));
    history.replaceState(null, '', box.value ? `?q=${encodeURIComponent(box.value)}` : location.pathname);
  };
  box.value = new URLSearchParams(location.search).get('q') ?? '';
  form.addEventListener('submit', e => { e.preventDefault(); go(); }); box.addEventListener('input', go); box.focus(); go();
}
