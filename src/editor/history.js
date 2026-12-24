/* cms.inator: the page at /cms/history/<collection>/<slug>. An entry's versions; what each changed; and Restore, which
   saves the old text as a new version, so nothing is ever taken out of the history. */
import { splitFrontMatter } from '../content/frontmatter.js';
import { readFrontMatter, readYaml } from '../content/yaml.js';
import { ARRIVED } from '../content/arrivals.js';
import { compareFields, compareText } from '../content/compare.js';
import { relationOptions } from './details.js';
import { ask, askAs } from './ask.js';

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
  askAs(site.me.person.id);
  const collection = site.collections.find(c => c.name === name), { versions } = history, texts = new Map();
  const textOf = async v => { if (!v) return null; if (!texts.has(v.id)) texts.set(v.id, (await ask(`${at}/version/${v.id}`)).text); return texts.get(v.id); };
  const label = v => `${day(v.at)}, ${v.by}`;
  const title = String(site.entries[name]?.find(e => e.slug === slug)?.title ?? site.entries[name]?.find(e => e.slug === slug)?.name ?? slug);
  let chosen = 0, against = 'before', source = false, turn = 0, who = false, credit = null, only = null;

  const shown = el('section', { class: 'h-shown', 'aria-label': 'What changed' });
  const list = el('ol', { class: 'h-list' }), status = el('p', { role: 'status', class: 'h-status' });
  const buttons = versions.map((v, i) => el('button', { type: 'button', on: () => { chosen = i; draw(); } },
    el('strong', {}, day(v.at)), el('span', {}, v.by), el('span', { class: 'h-where' }, [i === 0 && (history.deleted ? 'Deleted' : 'Current'), v.where === 'draft' ? 'Draft' : 'On the site', v.restored && 'Restored', v.moved && 'New address'].filter(Boolean).join(' · '))));
  list.append(...buttons.map(b => el('li', {}, b)));
  const choice = (value, text) => { const b = el('input', { type: 'radio', name: 'against', value, checked: value === against }); b.addEventListener('change', () => { against = value; draw(); }); return el('label', {}, b, ' ' + text); };
  const sourceBox = el('input', { type: 'checkbox' }); sourceBox.addEventListener('change', () => { source = sourceBox.checked; draw(); });
  const whoBox = !history.deleted && collection.kind !== 'data' && el('input', { type: 'checkbox' }), tools = el('fieldset', {}, el('legend', {}, 'Compare with'), choice('before', 'the version before'), choice('now', history.deleted ? 'now, when it\'s gone' : 'the current version')), sourceLabel = el('label', {}, sourceBox, ' Show the file itself');
  if (whoBox) whoBox.addEventListener('change', () => { who = whoBox.checked; draw(); });
  const restore = history.mayEdit && el('button', { type: 'button', class: 'h-restore', on: offerBack }, 'Restore this version');
  root.replaceChildren(el('header', {}, el('a', { href: collection.part === 'roles' ? '/cms/roles' : collection.part === 'settings' ? '/cms/' : `/cms/content/${encodeURIComponent(name)}` }, collection.part === 'settings' ? 'Dashboard' : collection.label), el('h1', {}, 'History of ', history.deleted ? title : el('a', { href: editAt }, title)),
      history.deleted && el('p', { class: 'h-gone' }, `${history.deleted.by} deleted this on GitHub on ${day(history.deleted.at)}. ${history.mayEdit ? 'To bring it back, choose a version and restore it. It comes back as a draft, so it isn\'t on the site until someone publishes it.' : ''}`)),
    el('div', { class: 'h-body' }, el('nav', { 'aria-label': 'Versions' }, list),
      el('div', {}, el('div', { class: 'h-tools' }, tools, sourceLabel, whoBox && el('label', {}, whoBox, ' Show who added what'), restore), status, shown)));

  function offerBack() {
    turn++;   // a comparison still on its way would write over the question
    const yes = el('button', { type: 'button', class: 'h-restore', on: bringBack }, 'Yes, restore it');
    status.replaceChildren(`Bring back the version from ${label(versions[chosen])}? It's saved as a new draft, so what's there now stays in the history. `, yes, ' ', el('button', { type: 'button', class: 'h-restore', on: () => { draw(); restore.focus(); } }, 'Cancel'));
    yes.focus();
  }
  async function bringBack() {
    const v = versions[chosen];
    status.textContent = 'Restoring…';
    try { await ask(at, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ restore: v.id, sha: history.sha }) }); location.reload(); }
    catch (e) { status.textContent = 'Not restored. ' + (e.conflict ? 'Someone saved this entry since you opened this page. Reload to see their version first.' : e.message); restore.focus(); }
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

  /** The text as it is now, marked by who saved each part. Each paragraph says it in words too. */
  async function drawWho(mine) {
    if (!credit) status.textContent = 'Looking through every version…';
    try { credit ??= await ask(at + '/credit'); } catch (e) { if (mine === turn) { status.textContent = e.message; shown.replaceChildren(); } return; }
    if (mine !== turn) return;
    const { versions: saves, paragraphs, all, decisions } = credit, on = t => new Date(t).toLocaleDateString(undefined, { dateStyle: 'medium' }), person = r => saves[r.from].by, names = [...new Set(paragraphs.flat().filter(r => r.text.trim()).map(person))];
    const mark = name => 'w-' + names.indexOf(name) % 6, words = name => paragraphs.flat().filter(r => person(r) === name).reduce((n, r) => n + (r.text.match(/[\p{L}\p{N}'’]+/gu)?.length ?? 0), 0), total = names.reduce((n, x) => n + words(x), 0);
    status.textContent = `Who saved each part of the text as it is now. They may not have composed it.${paragraphs.flat().some(r => r.arrived) ? ' Where the editor saw words arrive by pasting or from a file, it says so. Nothing said means it isn\'t known.' : ''}${decisions.length ? ' Approvals and publishing are the first on record for each part. It may have been on the site before that.' : ''}${all ? '' : ' Only the latest versions were looked through, so the oldest name may stand for others.'}`;
    const key = el('div', { class: 'h-key', role: 'group', 'aria-label': 'Show one person\'s words' }, ...names.map(n => el('button', { type: 'button', class: mark(n), 'aria-pressed': String(only === n), on: () => { only = only === n ? null : n; drawWho(mine).then(() => shown.querySelectorAll('.h-key button')[names.indexOf(n)]?.focus()); } }, `${n}, ${words(n)} ${words(n) === 1 ? 'word' : 'words'} (${total ? Math.round(100 * words(n) / total) : 0}%)`)));
    shown.replaceChildren(names.length ? key : el('p', {}, 'There\'s no text yet.'), ...paragraphs.map(p => {
      const by = new Map(); for (const r of p) if (r.text.trim()) by.set(person(r), Math.max(by.get(person(r)) ?? 0, r.from));
      // Who accepted it. Said of the whole paragraph only if it's true of every piece.
      const pieces = p.filter(r => r.text.trim()), took = ['approve', 'publish'].flatMap(action => {
        const found = pieces.map(r => r.accepted.find(n => decisions[n].action === action)), which = [...new Set(found.filter(n => n !== undefined))], does = { approve: 'pproved', publish: 'ublished' }[action];
        return which.map(n => `${which.length > 1 || found.includes(undefined) ? `Partly ${action === 'approve' ? 'a' : 'p'}` : action === 'approve' ? 'A' : 'P'}${does} by ${decisions[n].by ?? 'someone who has left'}, ${on(decisions[n].at)}`);
      });
      const kinds = [...new Set(pieces.filter(r => r.arrived).map(r => r.arrived.kind))], came = kinds.length ? [`${pieces.every(r => r.arrived?.all) ? '' : 'Partly '}${kinds.map((k, i) => (i || !pieces.every(r => r.arrived?.all) ? ARRIVED[k].toLowerCase() : ARRIVED[k])).join(', ')}`] : [];
      return el('div', { class: 'h-para' }, el('p', {}, ...p.map(r => el('span', { class: [mark(person(r)), only && person(r) !== only && 'h-faint'].filter(Boolean).join(' '), title: label(saves[r.from]) }, r.text))), el('p', { class: 'h-by' }, [...by].map(([n, i]) => (saves[i].at ? `${n}, ${on(saves[i].at)}` : n)).concat(came, took).join(' · ')));
    }));
  }

  async function draw() {
    const mine = ++turn, v = versions[chosen], other = against === 'now' ? versions[0] : versions[chosen + 1];
    buttons.forEach((b, i) => (i === chosen ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')));
    if (restore) restore.hidden = chosen === 0 || who;
    tools.hidden = sourceLabel.hidden = who; root.querySelector('.h-body').classList.toggle('h-alone', who);
    if (who) return drawWho(mine);
    status.textContent = 'Comparing…';
    let texts;
    // Always older first, so "added" means added since.
    try { texts = await Promise.all((against === 'now' ? [v, other] : [other, v]).map(textOf)); } catch (e) { if (mine === turn) { status.textContent = e.message; shown.replaceChildren(); } return; }
    if (mine !== turn) return;   // another version was chosen while this one was on its way
    const wasThere = texts.map(t => t !== null), [before, after] = texts.map(t => t ?? '');
    status.textContent = against === 'now' ? (chosen === 0 ? (history.deleted ? 'It was deleted here.' : 'This is the current version.') : `From ${label(v)}, to now:`) : !wasThere[1] ? `${v.by} deleted it on ${day(v.at)}:` : other && !wasThere[0] ? `${v.by} brought it back on ${day(v.at)}:` : other ? `What ${v.by} changed on ${day(v.at)}:` : 'The first version:';
    if (before === after) { shown.replaceChildren(el('p', {}, 'No difference.')); return; }
    if (source) { shown.replaceChildren(el('div', { class: 'h-source' }, ...drawText(compareText(before, after, { by: 'line' }), 'line'))); return; }
    const first = !other && against === 'before', split = t => (collection.kind === 'data' ? { fm: readYaml(t), raw: t, body: '' } : (({ frontMatter, body }) => ({ fm: readFrontMatter(frontMatter), raw: frontMatter, body }))(splitFrontMatter(t)));
    const a = split(before), b = split(after), { changes, unread } = compareFields(a.fm, b.fm), parts = compareText(a.body, b.body), out = [];
    if (changes.length) out.push(el('dl', {}, ...changes.flatMap(c => {
      const f = collection.fields.find(x => x.name === c.name), was = value(f, c.before), is = value(f, c.after), long = !first && was.length + is.length > 120;
      return [el('dt', {}, f?.label ?? c.name), el('dd', {}, ...(long ? drawText(compareText(was, is), 'paragraph') : first ? [is] : was === 'nothing' ? [mark('added', is)] : is === 'nothing' ? [mark('removed', was)] : ['from ', mark('removed', was), ' to ', mark('added', is)]))];
    })));
    if (unread.length && a.raw !== b.raw) out.push(el('p', { class: 'h-note' }, `${unread.join(', ')}: too complex to compare here. Choose "Show the file itself" to check.`));
    if (first) out.push(...b.body.trim().split(/\n{2,}/).map(t => el('p', {}, t)));   // all of it is new, so nothing is marked
    else if (parts.some(p => p.kind !== 'same')) out.push(...drawText(parts, 'paragraph'));
    else if (!out.length) out.push(el('p', {}, 'Only the spacing or layout of the file changed. Choose "Show the file itself" to see it.'));
    shown.replaceChildren(...out);
  }
  document.title = `History of ${title}`;
  if (versions.length) draw(); else status.textContent = 'No versions yet.';
} catch (e) { root.replaceChildren(el('p', { role: 'alert' }, e.message + ' ', el('a', { href: '/cms/' }, 'Dashboard'))); }
