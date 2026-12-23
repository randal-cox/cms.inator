/* cms.inator: the page at /cms/history/<collection>/<slug>. An entry's versions; what each changed; and Restore, which
   saves the old text as a new version, so nothing is ever taken out of the history. */
import { splitFrontMatter } from '../content/frontmatter.js';
import { readFrontMatter, readYaml } from '../content/yaml.js';
import { compareFields, compareText } from '../content/compare.js';
import { relationOptions } from './details.js';
import { ask } from './ask.js';

const root = document.querySelector('#cms'), { collection: name, slug } = root.dataset;
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (k === 'on') n.addEventListener('click', v); else if (v === true) n.setAttribute(k, ''); else if (v !== false && v != null) n.setAttribute(k, v);
  n.append(...kids.filter(k => k != null && k !== false));
  return n;
};
const at = `/cms/api/entry/${encodeURIComponent(name)}/${encodeURIComponent(slug)}`, editAt = `/cms/edit/${encodeURIComponent(name)}/${encodeURIComponent(slug)}`;
const day = t => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'no date');

try {
  const [site, history] = await Promise.all([ask('/cms/api/site'), ask(at + '/history')]);
  const collection = site.collections.find(c => c.name === name), { versions } = history, texts = new Map();
  const textOf = async v => { if (!v) return ''; if (!texts.has(v.id)) texts.set(v.id, (await ask(`${at}/version/${v.id}`)).text ?? ''); return texts.get(v.id); };
  const label = v => `${day(v.at)}, ${v.by}`;
  let chosen = 0, against = 'before', source = false, turn = 0;

  const shown = el('section', { class: 'h-shown', 'aria-live': 'polite', 'aria-label': 'What changed' });
  const list = el('ol', { class: 'h-list' }), status = el('p', { role: 'status', class: 'h-status' });
  const buttons = versions.map((v, i) => el('button', { type: 'button', on: () => { chosen = i; draw(); } },
    el('strong', {}, day(v.at)), el('span', {}, v.by), el('span', { class: 'h-where' }, [i === 0 && 'Current', v.where === 'draft' ? 'Draft' : 'On the site', v.restored && 'Restored', v.moved && 'New address'].filter(Boolean).join(' · '))));
  list.append(...buttons.map(b => el('li', {}, b)));
  const choice = (value, text) => { const b = el('input', { type: 'radio', name: 'against', value, checked: value === against }); b.addEventListener('change', () => { against = value; draw(); }); return el('label', {}, b, ' ' + text); };
  const sourceBox = el('input', { type: 'checkbox' }); sourceBox.addEventListener('change', () => { source = sourceBox.checked; draw(); });
  const restore = history.mayEdit && el('button', { type: 'button', class: 'h-restore', on: offerBack }, 'Restore this version');
  root.replaceChildren(el('header', {}, el('a', { href: '/cms/' }, 'All content'), el('h1', {}, 'History of ', el('a', { href: editAt }, slug))),
    el('div', { class: 'h-body' }, el('nav', { 'aria-label': 'Versions' }, list),
      el('div', {}, el('div', { class: 'h-tools' }, el('fieldset', {}, el('legend', {}, 'Compare with'), choice('before', 'the version before'), choice('now', 'the current version')), el('label', {}, sourceBox, ' Show the file itself'), restore), status, shown)));

  function offerBack() {
    const yes = el('button', { type: 'button', class: 'h-restore', on: bringBack }, 'Yes, restore it');
    status.replaceChildren(`Bring back the version from ${label(versions[chosen])}? It's saved as a new draft, so what's there now stays in the history. `, yes, ' ', el('button', { type: 'button', class: 'h-restore', on: draw }, 'Cancel'));
    yes.focus();
  }
  async function bringBack() {
    const v = versions[chosen];
    status.textContent = 'Restoring…';
    try { await ask(at, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ restore: v.id, sha: history.sha }) }); location.reload(); }
    catch (e) { status.textContent = 'Not restored. ' + (e.conflict ? 'Someone saved this entry since you opened this page. Reload to see their version first.' : e.message); }
  }

  const words = list => list.map(w => (w.kind === 'same' ? w.text : mark(w.kind, w.text)));
  // Said in words as well as colour, for a screen reader.
  const mark = (kind, text) => el(kind === 'added' ? 'ins' : 'del', {}, el('span', { class: 'sr' }, kind === 'added' ? '[added: ' : '[removed: '), text, el('span', { class: 'sr' }, ']'));
  function drawText(parts, unit) {
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.kind !== 'same') { out.push(el('p', { class: 'h-' + p.kind }, ...(p.words ? words(p.words) : [mark(p.kind, p.text)]))); continue; }
      let end = i; while (parts[end + 1]?.kind === 'same') end++;
      const run = parts.slice(i, end + 1).map(x => el('p', {}, x.text));
      out.push(run.length > 2 ? el('details', {}, el('summary', {}, `${run.length} ${unit}s unchanged`), ...run) : el('div', { class: 'h-same' }, ...run));
      i = end;
    }
    return out;
  }
  function value(field, v) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return 'nothing';
    const one = x => (field?.widget === 'relation' && relationOptions(field, site.entries).find(o => o.value === x)?.label) || (typeof x === 'object' ? JSON.stringify(x) : x === true ? 'yes' : x === false ? 'no' : String(x));
    return [].concat(v).map(one).join(', ');
  }

  async function draw() {
    const mine = ++turn, v = versions[chosen], other = against === 'now' ? versions[0] : versions[chosen + 1];
    buttons.forEach((b, i) => (i === chosen ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
    if (restore) restore.hidden = chosen === 0;
    status.textContent = 'Comparing…';
    let texts;
    // Always older first, so "added" means added since.
    try { texts = await Promise.all((against === 'now' ? [v, other] : [other, v]).map(textOf)); } catch (e) { if (mine === turn) { status.textContent = e.message; shown.replaceChildren(); } return; }
    if (mine !== turn) return;   // another version was chosen while this one was on its way
    const [before, after] = texts;
    status.textContent = against === 'now' ? (chosen === 0 ? 'This is the current version.' : `From ${label(v)}, to now:`) : other ? `What ${v.by} changed on ${day(v.at)}:` : 'The first version:';
    if (before === after) { shown.replaceChildren(el('p', {}, 'No difference.')); return; }
    if (source) { shown.replaceChildren(el('div', { class: 'h-source' }, ...drawText(compareText(before, after, { by: 'line' }), 'line'))); return; }
    const split = t => (collection.kind === 'data' ? { fm: readYaml(t), raw: t, body: '' } : (({ frontMatter, body }) => ({ fm: readFrontMatter(frontMatter), raw: frontMatter, body }))(splitFrontMatter(t)));
    const a = split(before), b = split(after), { changes, unread } = compareFields(a.fm, b.fm), parts = compareText(a.body, b.body), out = [];
    if (changes.length) out.push(el('dl', {}, ...changes.flatMap(c => {
      const f = collection.fields.find(x => x.name === c.name), was = value(f, c.before), is = value(f, c.after), long = was.length + is.length > 120;
      return [el('dt', {}, f?.label ?? c.name), el('dd', {}, ...(long ? drawText(compareText(was, is), 'paragraph') : ['from ', mark('removed', was), ' to ', mark('added', is)]))];
    })));
    if (unread.length && a.raw !== b.raw) out.push(el('p', { class: 'h-note' }, `${unread.join(', ')}: too complex to compare here. Choose "Show the file itself" to check.`));
    if (parts.some(p => p.kind !== 'same')) out.push(...drawText(parts, 'paragraph'));
    else if (!out.length) out.push(el('p', {}, 'Only the spacing or layout of the file changed. Choose "Show the file itself" to see it.'));
    shown.replaceChildren(...out);
  }
  document.title = `History of ${slug}`;
  if (versions.length) draw(); else status.textContent = 'No versions yet.';
} catch (e) { root.replaceChildren(el('p', { role: 'alert' }, e.message + ' ', el('a', { href: '/cms/' }, 'All content'))); }
