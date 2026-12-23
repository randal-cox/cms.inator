// draft.inator: breaks for print and PDF (docs/data-contract.md, "Breaks"). One line of its own:
//
//   {break page}                                  a new page starts here
//   {break column}                                the next column starts here (inside columns)
//   {break section}                               a new section, on a new page
//   {break section | start:continuous | columns:2}   a new section on the same page, in two columns
//
// On screen each is a labelled marker (a dashed rule saying "Page break"); in print the marker is hidden and only the
// break is left. Options after a `|`, as in {cite …} and {figure …}; ones this doesn't know, and kinds it doesn't know,
// are kept as written. Text that only mentions {break page} inside a line, and any in code, stays text.
// Plain browser JavaScript, no dependencies; the dialog builds its elements with the editor's el() (no inline handlers).

/** The line: up to three spaces, `{break kind}` or `{break kind | options}`, then only spaces. */
export const BREAK = /^ {0,3}\{break[ \t]+([a-z][a-z0-9-]*)[ \t]*(\|[^{}\n]*)?\}[ \t]*$/;

/** The kinds this knows, in the order the menus and the dialog list them. */
export const KINDS = [
  { id: 'page', label: 'Page break', hint: 'A new page starts here.' },
  { id: 'column', label: 'Column break', hint: 'The next column starts here. Only does something inside a section with columns.' },
  { id: 'section', label: 'Section break', hint: 'A new section starts here: on a new page or not, with its own number of columns.' }
];

/** Where a section starts (`start:`), the first being the default. Word's and LibreOffice's four section starts. */
export const STARTS = [
  { id: 'new-page', words: 'new page', label: 'On a new page' },
  { id: 'continuous', words: 'continuous', label: 'On the same page (continuous)' },
  { id: 'odd', words: 'odd page', label: 'On the next odd (right-hand) page' },
  { id: 'even', words: 'even page', label: 'On the next even (left-hand) page' }
];

/** How many columns a section can have (`columns:`). One is the default: the columns of the section before end. */
export const MAX_COLUMNS = 6;

const OPTION = /^([a-z][a-z0-9-]*)[ \t]*:[ \t]*(.*)$/i;
const unquote = v => (/^"(.*)"$/.test(v) ? v.slice(1, -1) : v);
const valid = {
  start: v => STARTS.some(s => s.id === v),
  columns: v => /^[1-9]\d*$/.test(v) && +v <= MAX_COLUMNS
};

/**
 * Read a break's options: `start:` and `columns:` (for a section) when their values are ones this knows; everything
 * else, in place and as written, in `options` too, so it's written back.
 * @param {string} kind
 * @param {string} text  What follows the kind: '' or '| start:odd | columns:2'.
 */
export function parseBreak(kind, text = '') {
  const options = String(text).replace(/^\|/, '').split('|').map(raw => {
    raw = raw.trim();
    const m = OPTION.exec(raw), key = m ? m[1].toLowerCase() : null, value = m ? unquote(m[2].trim()) : null;
    return { raw, key, value, known: kind === 'section' && !!key && !!valid[key] && valid[key](value) };
  }).filter(o => o.raw);
  const get = k => options.find(o => o.known && o.key === k)?.value;
  return { kind, options, start: get('start') || 'new-page', columns: get('columns') ? +get('columns') : null };
}

/**
 * The breaks in Markdown, outside fenced code (``` and ~~~) and outside inline code.
 * @param {string} text
 * @param {(at: number) => boolean} [inCode]  Another test for code (the editor's), checked as well.
 * @returns {Array<{ kind: 'break', type: string, start: number, end: number, raw: string, options: Array,
 *   begins: string, columns: number|null }>}  `type` is the break's kind (page, column, section, or one not known);
 *   `begins` and `columns` are a section's start: and columns: (new-page and null when not given).
 */
export function findBreaks(text, inCode = () => false) {
  const found = [];
  let at = 0, fence = null;
  for (const line of String(text).split('\n')) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) { if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !line.slice(f[0].length).trim()) fence = null; }
    else if (f) fence = f[1];
    else {
      const m = BREAK.exec(line);
      if (m && !inCode(at)) {
        const b = parseBreak(m[1], m[2] || '');
        found.push({ kind: 'break', type: b.kind, start: at, end: at + line.length, raw: line, options: b.options, begins: b.start, columns: b.columns });
      }
    }
    at += line.length + 1;
  }
  return found;
}

/** Is this a kind this knows? */
export const knownKind = type => KINDS.some(k => k.id === type);

/**
 * What a break is called, in the order a reader wants it: "Page break", "Section break · new page · 2 columns".
 * A kind this doesn't know reads "Break: line".
 * @param {{ type: string, begins?: string, columns?: number|null }} b
 * @param {string} [joiner]  ' · ' to show, ', ' to say.
 */
export function breakLabel(b, joiner = ' · ') {
  const kind = KINDS.find(k => k.id === b.type);
  if (!kind) return `Break: ${b.type}`;
  if (b.type !== 'section') return kind.label;
  const start = STARTS.find(s => s.id === (b.begins || 'new-page'));
  return [kind.label, start.words, b.columns && `${b.columns} column${b.columns === 1 ? '' : 's'}`].filter(Boolean).join(joiner);
}

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * The HTML a host renders for a break's marker (the classes' print rules do the breaking):
 *   <div class="di-break di-break-section di-break-start-odd" role="separator"
 *     aria-label="Section break, odd page, 2 columns"><span>Section break · odd page · 2 columns</span></div>
 */
export function breakHTML(b) {
  const cls = ['di-break', 'di-break-' + b.type, b.type === 'section' && 'di-break-start-' + (b.begins || 'new-page')].filter(Boolean).join(' ');
  return `<div class="${esc(cls)}" role="separator" aria-label="${esc(breakLabel(b, ', '))}"><span>${esc(breakLabel(b))}</span></div>`;
}

/** The wrapper a section with columns puts around what follows it, up to the next section break or the end. */
export const columnsOpen = n => `<div class="di-columns di-columns-${n}">`;
export const COLUMNS_CLOSE = '</div>';

/** What a chip in Tidy view shows for a break. */
export function breakChip(b) {
  const label = breakLabel(b);
  const does = { page: 'a new page starts here in print and PDF', column: 'the next column starts here, inside columns',
    section: 'a new section starts here' }[b.type] || 'kept as written; this editor doesn\'t know this kind';
  return { from: b.start, to: b.end, kind: 'break', text: label, title: `${label}: ${does}. Click, or press Enter just before it, to change it.` };
}

/**
 * The line a break is written as. With `was` (the break as it was found), its options stay where they were and as
 * they were written: ones this doesn't know always, `start:` and `columns:` while their values don't change. A value
 * changed to the default (start:new-page, columns:1) is taken out; a new one goes at the end. Section options go when
 * the kind is no longer a section.
 * @param {{ type: string, begins?: string, columns?: number|null }} b
 * @param {{ options: Array }} [was]
 */
export function writeBreak(b, was = null) {
  const section = b.type === 'section';
  const now = { start: b.begins || 'new-page', columns: String(b.columns || 1) };
  const want = { start: section && now.start !== 'new-page' ? now.start : null, columns: section && b.columns > 1 ? String(b.columns) : null };
  const out = [], done = {};
  for (const o of was?.options || []) {
    if (o.known) {
      if (!section || done[o.key]) continue;
      done[o.key] = true;
      if (now[o.key] === o.value) out.push(o.raw);
      else if (want[o.key]) out.push(`${o.key}:${want[o.key]}`);
    } else if (section && o.key in want && want[o.key] && !done[o.key]) { done[o.key] = true; out.push(`${o.key}:${want[o.key]}`); }
    else out.push(o.raw);
  }
  for (const k of ['start', 'columns']) if (want[k] && !done[k]) out.push(`${k}:${want[k]}`);
  return `{break ${b.type}${out.length ? ' | ' + out.join(' | ') : ''}}`;
}

/**
 * Where Insert, Break goes: its own paragraph at the cursor (or in place of the selection), with blank lines around
 * it as needed.
 * @returns {{ text: string, caret: number }}  The text to put in, and where the cursor goes after it, from its start.
 */
export function breakInsert(value, start, end = start, line = '{break page}') {
  const before = value.slice(0, start), after = value.slice(end);
  const pre = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const post = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const text = pre + line + post;
  return { text, caret: text.length };
}

/**
 * What Delete takes out: the break's line, its line ending, and one blank line, so the paragraphs either side are
 * separated by one blank line again.
 * @returns {{ start: number, end: number }}
 */
export function breakDeletion(value, b) {
  let z = b.end;
  if (value[z] === '\n') z++;
  if (value[z] === '\n' && (b.start === 0 || value.slice(b.start - 2, b.start) === '\n\n')) z++;
  return { start: b.start, end: z };
}

let ids = 0;
/**
 * The Break dialog: the kind, a section's options, what it writes; Save (once something changed), Delete, Cancel.
 * @param {object} editor  The editor's bridge: { el, root, getText, replace, announce, focus }.
 * @param {object} found  The break, as findBreaks gives it.
 */
export function openBreak(editor, found) {
  const { el } = editor, n = ++ids;
  const state = { type: found.type, begins: found.begins || 'new-page', columns: found.columns };
  const opened = writeBreak(found, found);
  const opener = document.activeElement;
  const radios = (name, legend, list, value, change) => el('fieldset', { class: 'di-import-item' }, [el('legend', { text: legend }),
    ...list.map(x => {
      const id = `di-break-${n}-${name}-${x.id}`;
      const r = el('input', { type: 'radio', name: `di-break-${n}-${name}`, id, value: x.id, 'aria-describedby': x.hint ? id + '-hint' : null });
      r.checked = x.id === value;
      r.addEventListener('change', () => { if (r.checked) change(x.id); });
      return el('div', { class: 'di-import-choice' }, [r, el('label', { for: id }, [el('span', { text: x.label }), x.hint && el('small', { id: id + '-hint', text: ' ' + x.hint })])]);
    })]);
  // A kind this doesn't know stays one of the choices, so it can be kept.
  const kinds = knownKind(found.type) ? KINDS : [...KINDS, { id: found.type, label: `Keep as written: ${found.type}`, hint: 'This editor doesn\'t know this kind.' }];
  const kindSet = radios('kind', 'Kind', kinds, state.type, v => { state.type = v; draw(); });
  const startSet = radios('start', 'The section starts', STARTS, state.begins, v => { state.begins = v; draw(); });
  const colId = `di-break-${n}-columns`;
  const colSelect = el('select', { id: colId, 'aria-describedby': colId + '-hint' },
    Array.from({ length: MAX_COLUMNS }, (_, i) => el('option', { value: String(i + 1), text: i ? `${i + 1} columns` : '1 column' })));
  colSelect.value = String(state.columns || 1);
  colSelect.addEventListener('change', () => { state.columns = +colSelect.value; draw(); });
  const sectionBox = el('div', { class: 'di-break-section-options' }, [startSet,
    el('div', { class: 'di-break-columns' }, [el('label', { for: colId, text: 'Columns in this section' }), colSelect,
      el('p', { class: 'hint', id: colId + '-hint', text: 'Until the next section break. In print and in the preview.' })])]);
  const extras = found.options.filter(o => !o.known);
  const kept = extras.length ? el('p', { class: 'hint', text: `Also kept as written: ${extras.map(o => o.raw).join(' | ')}` }) : null;
  const out = el('output', { class: 'di-code' });
  const problem = el('p', { class: 'di-error', role: 'alert' });
  const cancel = el('button', { type: 'button', class: 'di-quiet', text: 'Cancel' });
  const remove = el('button', { type: 'button', class: 'di-quiet di-danger', text: 'Delete' });
  const save = el('button', { type: 'submit', class: 'di-primary', text: 'Save' });
  const titleId = `di-break-${n}-title`;
  const form = el('form', { method: 'dialog' }, [el('h2', { id: titleId, text: 'Break' }), kindSet, sectionBox, kept,
    el('h3', { text: 'What it writes' }), out, problem, el('div', { class: 'di-actions' }, [remove, el('span', { class: 'di-spacer' }), cancel, save])]);
  const dialog = el('dialog', { class: 'di-dialog di-ask di-break-dialog', 'aria-labelledby': titleId }, [form]);
  editor.root.append(dialog);

  function draw() {
    sectionBox.hidden = state.type !== 'section';
    out.textContent = writeBreak(state, found);
    problem.textContent = '';
    // Save stays unavailable until the break would be written differently.
    if (out.textContent === opened) { save.setAttribute('aria-disabled', 'true'); save.title = 'Nothing changed yet'; }
    else { save.removeAttribute('aria-disabled'); save.removeAttribute('title'); }
  }
  const close = () => { dialog.close(); dialog.remove(); if (opener?.isConnected) opener.focus(); else editor.focus(); };
  // The article mustn't have changed under the dialog: the line is where it was, as it was.
  const still = () => editor.getText().slice(found.start, found.end) === found.raw;
  cancel.addEventListener('click', close);
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  remove.addEventListener('click', () => {
    if (!still()) { problem.textContent = 'The article changed while this was open. Cancel and try again.'; return; }
    const d = breakDeletion(editor.getText(), found);
    dialog.close(); dialog.remove();
    editor.replace(d.start, d.end, '', [0, 0]);
    editor.announce(`${breakLabel(found, ', ')} deleted.`);
  });
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (save.getAttribute('aria-disabled') === 'true') { problem.textContent = 'Nothing changed yet.'; return; }
    if (!still()) { problem.textContent = 'The article changed while this was open. Cancel and try again.'; return; }
    const line = writeBreak(state, found);
    dialog.close(); dialog.remove();
    editor.replace(found.start, found.end, line, [line.length, line.length]);
    editor.announce(`Saved: ${breakLabel({ ...state }, ', ')}.`);
  });
  draw();
  dialog.showModal();
  (kindSet.querySelector('input:checked') || kindSet.querySelector('input')).focus();
}
