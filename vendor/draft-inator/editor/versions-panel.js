// draft.inator: the Versions panel (File → Versions…). It sits where the preview is, so the writer can read the text
// while choosing: the list, grouped by sitting; a word-by-word comparison of a chosen version with the current text,
// or of any two versions (Compare two…), on the merge engine's `compare` (merge.js: paragraphs aligned, moves found,
// markers whole); and Restore, Undo this version's changes (the editor's merge view, with merge.js's `revert`), Copy
// its text, Rename, and Remove. The store is the host's or the browser's (versions.js); the editor
// does Restore and naming (it owns the text and the Undo history). Plain browser JavaScript; no inline handlers.
// See docs/versions-and-save.md, section 5.
import { groupSittings, lineDiff, kindLabel, whenLabel, changeLabel } from './versions.js';
import { compare as compareTexts } from './merge.js';

function el(tag, attrs = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') n.textContent = v;
    else if (k === 'class') n.className = v;
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  for (const kid of [].concat(kids)) if (kid) n.append(kid);
  return n;
}
const time = iso => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
let uid = 0;

/**
 * @param {object} p
 * @param {object} p.store  The storage interface (list, read; rename and remove where offered).
 * @param {() => string} p.getText  The current text.
 * @param {(info: object) => Promise<void>} p.restore  The editor's Restore (or the host's).
 * @param {(info: object) => void} p.rename  Opens the editor's name dialog for this version.
 * @param {(msg: string) => void} p.announce  Says something to screen readers.
 * @param {() => void} p.onClose  Called when the panel closes (the editor puts the focus back in the text).
 * @param {(job: { info, before, after }) => void} [p.undoChanges]  Undo this version's changes: the editor's merge view.
 */
export function createVersionsPanel({ store, getText, restore, rename, announce, onClose, undoChanges = null }) {
  const id = 'di-v-' + ++uid;
  const where = store.where || 'the host';
  const heading = el('h2', { id: id + '-h', text: 'Versions' });
  const closeButton = el('button', { type: 'button', class: 'di-quiet', text: 'Close' });
  const whereNote = el('p', { class: 'di-v-where', text: where === 'this browser' ? 'Kept in this browser only. Clearing this site’s data removes them.' : `Kept on ${where}.` });
  const note = el('p', { class: 'di-v-note', role: 'status', 'aria-live': 'polite' });
  const current = el('p', { class: 'di-v-current' });
  const list = el('ul', { class: 'di-v-groups', 'aria-label': 'Versions, newest first, grouped by sitting' });
  const more = el('button', { type: 'button', class: 'di-quiet', text: 'Show older versions', hidden: true });
  const twoButton = el('button', { type: 'button', class: 'di-quiet', text: 'Compare two…', 'aria-expanded': 'false', 'aria-controls': id + '-two' });
  const nav = el('nav', { class: 'di-v-list', 'aria-labelledby': id + '-h' }, [current, list, more]);
  // Compare two…: any two versions, the older first.
  const fromSel = el('select', { id: id + '-from' }), toSel = el('select', { id: id + '-to' });
  const twoGo = el('button', { type: 'button', class: 'di-primary', text: 'Compare' });
  const twoSummary = el('p', { class: 'di-v-summary', role: 'status' });
  const twoDiff = el('div', { class: 'di-v-diff', role: 'region', 'aria-label': 'What changed between the two versions' });
  const two = el('div', { class: 'di-v-two', id: id + '-two', role: 'group', 'aria-labelledby': id + '-two-h', hidden: true }, [
    el('h3', { id: id + '-two-h', tabindex: '-1', text: 'Compare two versions' }),
    el('div', { class: 'di-v-actions' }, [el('label', { for: fromSel.id, text: 'From' }), fromSel, el('label', { for: toSel.id, text: 'to' }), toSel, twoGo]),
    el('p', { class: 'di-v-legend' }, [el('del', { text: 'only in the first' }), document.createTextNode(' · '), el('ins', { text: 'only in the second' })]),
    twoSummary, twoDiff
  ]);

  const dHeading = el('h3', { tabindex: '-1' });
  const dMeta = el('p', { class: 'di-v-meta' });
  const restoreButton = el('button', { type: 'button', class: 'di-primary', text: 'Restore this version' });
  const undoButton = el('button', { type: 'button', class: 'di-quiet', text: 'Undo this version’s changes', hidden: typeof undoChanges !== 'function' });
  const copyButton = el('button', { type: 'button', class: 'di-quiet', text: 'Copy its text' });
  const renameButton = el('button', { type: 'button', class: 'di-quiet', text: 'Rename…', hidden: typeof store.rename !== 'function' });
  const removeButton = el('button', { type: 'button', class: 'di-quiet', text: 'Remove…', hidden: typeof store.remove !== 'function' });
  const confirmText = el('span');
  const confirmYes = el('button', { type: 'button', class: 'di-danger', text: 'Remove' });
  const confirmNo = el('button', { type: 'button', class: 'di-quiet', text: 'Cancel' });
  const confirm = el('div', { class: 'di-v-confirm', role: 'group', 'aria-label': 'Remove this version?', hidden: true }, [confirmText, el('span', { class: 'di-v-actions' }, [confirmYes, confirmNo])]);
  const exact = el('input', { type: 'checkbox', id: id + '-exact' });
  const prevChange = el('button', { type: 'button', class: 'di-quiet', text: 'Previous change' });
  const nextChange = el('button', { type: 'button', class: 'di-quiet', text: 'Next change' });
  const summary = el('p', { class: 'di-v-summary' });
  const diff = el('div', { class: 'di-v-diff', 'aria-label': 'What changed between this version and the current text', role: 'region' });
  const detail = el('div', { class: 'di-v-detail', hidden: true }, [
    dHeading, dMeta,
    el('div', { class: 'di-v-actions' }, [restoreButton, undoButton, copyButton, renameButton, removeButton]), confirm,
    el('h4', { text: 'Compared with the current text' }),
    el('p', { class: 'di-v-legend' }, [el('del', { text: 'only in this version' }), document.createTextNode(' · '), el('ins', { text: 'only in the current text' })]),
    el('div', { class: 'di-v-tools' }, [el('label', { for: id + '-exact' }, [exact, document.createTextNode(' Show the exact source')]), prevChange, nextChange]),
    summary, diff
  ]);
  const element = el('section', { class: 'di-pane di-versions', 'aria-labelledby': id + '-h', hidden: true }, [
    el('div', { class: 'di-v-head' }, [heading, el('span', { class: 'di-v-actions' }, [twoButton, closeButton])]), whereNote, note, two, nav, detail
  ]);

  let items = [], selected = null, selectedText = null, changeAt = -1, open = false, loading = null;

  const say = msg => { note.textContent = msg; };
  function itemButton(v) {
    const kind = kindLabel(v);
    const label = [time(v.at), kind, v.name && `“${v.name}”`, changeLabel(v)].filter(Boolean).join(' · ');
    const b = el('button', { type: 'button', class: 'di-v-item di-v-' + kind.replace(' ', '-'), 'data-id': v.id, 'aria-pressed': String(selected?.id === v.id) }, [
      el('span', { class: 'di-v-time', text: time(v.at) }), el('span', { class: 'di-v-kind', text: kind }),
      v.name && el('span', { class: 'di-v-name', text: v.name }), el('span', { class: 'di-v-size', text: changeLabel(v) })
    ]);
    b.setAttribute('aria-label', label);
    return el('li', {}, [b]);
  }
  const countCurrent = () => { current.textContent = `Current text · ${(getText().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length} words`; };
  function draw() {
    list.replaceChildren();
    countCurrent();
    if (!items.length) { list.append(el('li', { class: 'di-v-empty', text: 'No versions yet. One is kept when you pause, every few minutes while you write, and when you save.' })); return; }
    groupSittings(items).forEach((g, k) => {
      const n = g.items.length;
      const span = whenLabel(g.from) + (time(g.from) === time(g.to) ? '' : ' to ' + time(g.to));
      const sum = el('summary', { text: `${span} · ${n} version${n === 1 ? '' : 's'} · ${changeLabel(g)}` });
      const det = el('details', { class: 'di-v-sitting' }, [sum, el('ul', {}, g.items.map(itemButton))]);
      const notable = el('ul', { class: 'di-v-notable', 'aria-label': 'Saved and named versions in this sitting' }, g.notable.map(itemButton));
      det.addEventListener('toggle', () => { notable.hidden = det.open || !g.notable.length; });
      det.open = k === 0 || g.items.some(v => v.id === selected?.id);
      notable.hidden = det.open || !g.notable.length;
      list.append(el('li', {}, [det, notable]));
    });
  }
  async function load({ keep = true } = {}) {
    if (loading) return loading;
    loading = (async () => {
      try {
        const r = await store.list({ limit: 50 });
        items = r.items; more.hidden = !r.more;
        if (keep && selected && !items.some(v => v.id === selected.id)) clearSelection();
        else if (selected) selected = items.find(v => v.id === selected.id) || selected;
        draw();
        if (!two.hidden) fillTwo();
        if (selected) await compare();
      } catch (e) { say('The versions couldn’t be read: ' + (e?.message || e)); }
      finally { loading = null; }
    })();
    return loading;
  }
  more.addEventListener('click', async () => {
    try {
      const r = await store.list({ before: items[items.length - 1]?.id, limit: 50 });
      items = items.concat(r.items); more.hidden = !r.more; draw();
      say(`${r.items.length} older version${r.items.length === 1 ? '' : 's'} shown.`);
    } catch (e) { say('Older versions couldn’t be read: ' + (e?.message || e)); }
  });
  function clearSelection() { selected = null; selectedText = null; detail.hidden = true; }

  async function select(v) {
    selected = v; confirm.hidden = true;
    for (const b of list.querySelectorAll('.di-v-item')) b.setAttribute('aria-pressed', String(b.dataset.id === v.id));
    try { selectedText = (await store.read(v.id)).text; }
    catch (e) {
      if (e?.code === 'not-found') { say('That version is no longer there.'); clearSelection(); await load(); return; }
      say('That version couldn’t be read: ' + (e?.message || e)); return;
    }
    detail.hidden = false;
    const kind = kindLabel(v);
    dHeading.textContent = `${whenLabel(v.at)}${v.name ? ` · “${v.name}”` : ''}`;
    dMeta.textContent = [kind[0].toUpperCase() + kind.slice(1), v.reason && (REASONS[v.reason] || v.reason), `${v.words ?? '?'} words`,
      v.restoredFrom && 'restored from an earlier version', v.actor?.name && `by ${v.actor.name}`].filter(Boolean).join(' · ');
    removeButton.hidden = typeof store.remove !== 'function';
    renameButton.hidden = typeof store.rename !== 'function';
    await compare();
    dHeading.focus();
  }
  const REASONS = { pause: 'made at a pause', timer: 'made while writing', leave: 'made on leaving the page', import: 'made around Import citations',
    'open-file': 'made around Import a file', paste: 'made around a large paste', replace: 'made around replacing the text', restore: 'made around a Restore',
    save: 'made by Save', recovered: 'kept in this browser when a tab closed', sitting: 'the text at the start of a sitting', merge: 'made around a merge' };

  function compare() {
    if (selectedText == null) return;
    const now = getText();
    changeAt = -1;
    diff.replaceChildren();
    if (exact.checked) {
      const r = lineDiff(selectedText, now);
      const pre = el('pre', { class: 'di-v-source' });
      for (const row of r.rows) {
        const line = row.line + '\n';
        pre.append(row.kind === 'same' ? document.createTextNode(line) : el(row.kind === 'add' ? 'ins' : 'del', { 'data-change': '', tabindex: '-1', text: line }));
      }
      diff.append(pre);
      summary.textContent = r.added || r.removed ? `${r.removed} line${r.removed === 1 ? '' : 's'} only in this version, ${r.added} only in the current text.` + (r.simplified ? ' Simplified: the changed stretch is shown whole.' : '') : 'The source is the same.';
      return;
    }
    const r = comparison(selectedText, now);
    if (r.identical) { summary.textContent = 'This version is the same as the current text.'; return; }
    summary.textContent = (r.spacingOnly ? 'Only spacing differs from the current text.' : `Since this version: ${changeLabel(r)}; ${r.changed} paragraph${r.changed === 1 ? '' : 's'} changed.`) +
      (r.simplified ? ' The comparison was simplified (too long to compare word by word): changed paragraphs are shown whole.' : '');
    drawBlocks(diff, r.blocks, LABELS.now);
  }
  // merge.js's compare, with each block's text (the panel shows it) and a spacing-only flag.
  function comparison(a, b) {
    const r = compareTexts(a, b);
    const blocks = r.blocks.map(x => (x.text != null || x.parts ? x : { ...x, text: b.slice(x.b[0], x.b[1]) }));
    const spacingOnly = !r.identical && blocks.every(x => x.type === 'same');
    return { ...r, blocks, spacingOnly, spacing: spacingOnly };
  }
  const LABELS = {
    now: { del: 'Paragraph only in this version', ins: 'Paragraph only in the current text', moved: 'Moved here since this version', from: 'Was here in this version (moved)' },
    two: { del: 'Paragraph only in the first', ins: 'Paragraph only in the second', moved: 'Moved here in the second', from: 'Was here in the first (moved)' }
  };
  function drawBlocks(into, blocks, words) {
    into.replaceChildren();
    const para = b => paraOf(b, words);
    const diff = into;
    let same = [];
    const foldSame = () => {
      if (!same.length) return;
      if (same.length < 3) for (const b of same) diff.append(para(b));
      else {
        diff.append(para(same[0]));
        const mid = same.slice(1, -1);
        diff.append(el('details', { class: 'di-v-fold' }, [el('summary', { text: `${mid.length} unchanged paragraph${mid.length === 1 ? '' : 's'}` }), ...mid.map(para)]));
        diff.append(para(same[same.length - 1]));
      }
      same = [];
    };
    for (const b of blocks) {
      if (b.type === 'same') { same.push(b); continue; }
      foldSame();
      diff.append(para(b));
    }
    foldSame();
  }
  function paraOf(b, words) {
    if (b.type === 'same') return el('p', { class: 'di-v-same' + (b.spacing ? ' di-v-spacing' : '') }, [document.createTextNode(b.text), b.spacing && el('span', { class: 'di-v-flag', text: ' (spacing changed)' })]);
    if (b.type === 'changed') {
      const p = el('p', { class: 'di-v-changed', 'data-change': '', tabindex: '-1' });
      for (const part of b.parts) p.append(part.type === 'same' ? document.createTextNode(part.text) : el(part.type, { text: part.text }));
      return p;
    }
    if (b.type === 'del') return el('div', { class: 'di-v-para di-v-del', 'data-change': '', tabindex: '-1' }, [el('span', { class: 'di-v-flag', text: words.del }), el('del', { text: b.text })]);
    if (b.type === 'ins') return el('div', { class: 'di-v-para di-v-ins', 'data-change': '', tabindex: '-1' }, [el('span', { class: 'di-v-flag', text: words.ins }), el('ins', { text: b.text })]);
    if (b.type === 'moved') {
      // Moved and changed: the words that differ marked, as for a changed paragraph.
      const body = b.parts ? el('p', {}, b.parts.map(part => (part.type === 'same' ? document.createTextNode(part.text) : el(part.type, { text: part.text })))) : el('p', { text: b.text });
      return el('div', { class: 'di-v-para di-v-moved', 'data-change': '', tabindex: '-1' }, [el('span', { class: 'di-v-flag', text: words.moved + (b.parts ? ' (and changed)' : b.spacing ? ' (spacing changed)' : '') }), body]);
    }
    return el('div', { class: 'di-v-para di-v-moved-from' }, [el('span', { class: 'di-v-flag', text: words.from }), el('p', { text: b.text })]);
  }
  function moveChange(step) {
    const all = [...diff.querySelectorAll('[data-change]')];
    if (!all.length) { say('No changes to move between.'); return; }
    changeAt = (changeAt + step + all.length) % all.length;
    const t = all[changeAt];
    t.closest('details')?.setAttribute('open', '');
    t.focus(); t.scrollIntoView?.({ block: 'center' });
    say(`Change ${changeAt + 1} of ${all.length}.`);
  }
  prevChange.addEventListener('click', () => moveChange(-1));
  nextChange.addEventListener('click', () => moveChange(1));
  exact.addEventListener('change', () => compare());

  list.addEventListener('click', e => {
    const b = e.target.closest('.di-v-item');
    if (!b) return;
    const v = items.find(x => x.id === b.dataset.id);
    if (v) select(v);
  });
  // Arrows move between sittings and versions; Enter or Space opens (the buttons' and summaries' own keys).
  nav.addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const all = [...nav.querySelectorAll('summary, .di-v-item, .di-v-list > button')].filter(n => n.offsetParent !== null || n === document.activeElement);
    const i = all.indexOf(document.activeElement);
    if (i < 0 && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const t = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    all[t]?.focus();
  });
  element.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); if (!confirm.hidden) { confirm.hidden = true; removeButton.focus(); } else api.close(); }
  });

  restoreButton.addEventListener('click', async () => {
    if (!selected) return;
    restoreButton.disabled = true;
    try { await restore(selected); await load(); }
    catch (e) { say('Not restored: ' + (e?.message || e)); }
    finally { restoreButton.disabled = false; }
  });
  copyButton.addEventListener('click', async () => {
    if (selectedText == null) return;
    try { await navigator.clipboard.writeText(selectedText); say('Its text is copied.'); }
    catch { say('This browser didn’t allow copying. Show the exact source and copy from there.'); }
  });
  renameButton.addEventListener('click', () => { if (selected) rename(selected); });
  // Undo this version's changes: what it changed, taken out of the current text, keeping everything since. "Before"
  // is the version it was made from (its `base`), or else the one listed just before it.
  undoButton.addEventListener('click', async () => {
    if (!selected || selectedText == null) return;
    let before = null;
    if (selected.base) { try { before = (await store.read(selected.base)).text; } catch { before = null; } }
    if (before == null) {
      const i = items.findIndex(v => v.id === selected.id), older = i >= 0 ? items[i + 1] : null;
      if (older) { try { before = (await store.read(older.id)).text; } catch { before = null; } }
    }
    if (before == null) { say('This is the first version kept: there’s nothing before it to go back to. Restore an older one instead, or edit the text.'); return; }
    if (before === selectedText) { say('This version changed nothing from the one before it.'); return; }
    undoChanges({ info: selected, before, after: selectedText });
  });
  const optionLabel = v => [whenLabel(v.at), time(v.at), kindLabel(v), v.name && `“${v.name}”`].filter(Boolean).join(' · ');
  let twoFilled = false;
  function fillTwo() {
    const keep = twoFilled ? [fromSel.value, toSel.value] : [null, null];
    for (const sel of [fromSel, toSel]) sel.replaceChildren(...items.map(v => el('option', { value: v.id, text: optionLabel(v) })));
    toSel.append(el('option', { value: '', text: 'The current text' }));
    const has = v => v === '' || items.some(x => x.id === v);
    fromSel.value = keep[0] && has(keep[0]) ? keep[0] : items[1]?.id ?? items[0]?.id ?? '';
    toSel.value = keep[1] != null && has(keep[1]) ? keep[1] : items[0]?.id ?? '';
    twoFilled = true;
  }
  twoButton.addEventListener('click', () => {
    const show = two.hidden;
    two.hidden = !show; twoButton.setAttribute('aria-expanded', String(show));
    if (show) { fillTwo(); if (!items.length) twoSummary.textContent = 'No versions yet to compare.'; two.querySelector('h3').focus(); }
  });
  twoGo.addEventListener('click', async () => {
    try {
      const a = fromSel.value ? (await store.read(fromSel.value)).text : getText();
      const b = toSel.value ? (await store.read(toSel.value)).text : getText();
      const r = comparison(a, b);
      if (r.identical) { twoSummary.textContent = 'The two are the same.'; twoDiff.replaceChildren(); return; }
      twoSummary.textContent = (r.spacingOnly ? 'Only spacing differs.' : `From the first to the second: ${changeLabel(r)}; ${r.changed} paragraph${r.changed === 1 ? '' : 's'} changed.`) +
        (r.simplified ? ' Simplified: changed paragraphs are shown whole.' : '');
      drawBlocks(twoDiff, r.blocks, LABELS.two);
    } catch (e) { twoSummary.textContent = 'Those versions couldn’t be read: ' + (e?.message || e); }
  });
  removeButton.addEventListener('click', () => {
    if (!selected) return;
    if (selected.removable === false) { say('This version can’t be removed' + (selected.whyNot ? ': ' + selected.whyNot : '.')); return; }
    confirmText.textContent = where === 'this browser' ? 'Remove this version from this browser? It can’t be brought back.' + (selected.name ? ' It has a name: pruning would never have removed it.' : '')
      : `Remove this version from ${where}? It can’t be brought back.`;
    confirm.hidden = false; confirmNo.focus();
  });
  confirmNo.addEventListener('click', () => { confirm.hidden = true; removeButton.focus(); });
  confirmYes.addEventListener('click', async () => {
    const v = selected;
    confirm.hidden = true;
    try {
      await store.remove(v.id);
      clearSelection(); await load();
      say(where === 'this browser' ? 'Removed from this browser.' : `Removed from ${where}.`);
      (list.querySelector('.di-v-item') || closeButton).focus();
    } catch (e) {
      if (e?.code === 'not-found') { clearSelection(); await load(); say('It was already gone.'); }
      else say('Not removed: ' + (e?.message || e));
    }
  });
  closeButton.addEventListener('click', () => api.close());

  const api = {
    element,
    get isOpen() { return open; },
    async open() {
      open = true; element.hidden = false;
      await load();
      heading.setAttribute('tabindex', '-1'); heading.focus();
      announce(`Versions: ${items.length ? `${items.length} shown, newest first` : 'none yet'}.`);
    },
    close() { if (!open) return; open = false; element.hidden = true; confirm.hidden = true; onClose?.(); },
    /** New versions, or a version renamed: list again, keeping the choice. */
    refresh() { if (open) return load(); },
    /** Choose a version by id (the editor's Compare, for a newer version saved elsewhere). */
    async show(vid) { if (!open) await api.open(); const v = items.find(x => x.id === vid); if (v) await select(v); else say('That version isn’t listed yet.'); },
    /** The text changed: compare again (the editor calls this after a pause). */
    textChanged() { if (open) { countCurrent(); if (selected) compare(); } },
    say
  };
  return api;
}
