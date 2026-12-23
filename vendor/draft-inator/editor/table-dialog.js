// draft.inator: the table editor. A grid to type in, with a title above it and a caption under it, as the table will
// be set. Rows and columns are added with small "+" handles that appear between them (on hover), or from each row's
// and column's menu (insert, move, delete, and a column's alignment as three toggles); a paste from Excel, Google
// Sheets, or Numbers spreads across the grid and grows it. Everything works from the keyboard (the keys are listed in
// the dialog) and is announced. It writes an ordinary Markdown table (wrapped in {table …} … {/table} when it has a
// title, label, caption, or style) as one undoable step, and opens the table the cursor is in. See tables.js for the
// format. No inline handlers, no inline styles: the host's Content Security Policy is strict.
import { writeTableBlock, parsePastedGrid, tableAt, findTables, suggestLabel, TABLE_LABEL, TABLE_STYLES } from './tables.js';

const STYLE_NAMES = { '': 'The site\'s usual', compact: 'Compact', striped: 'Striped rows', plain: 'Plain (no lines)' };
const ALIGN_NAMES = { left: 'Left', center: 'Centre', right: 'Right' };
const MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '');
const ALT = MAC ? '⌥' : 'Alt+';

// Line icons, drawn with currentColor so they follow the theme.
const PATHS = {
  plus: 'M12 5v14M5 12h14',
  caret: 'M8 10l4 4 4-4',
  dots: 'M12 6h.01M12 12h.01M12 18h.01',
  left: 'M4 6h16M4 10h10M4 14h16M4 18h10',
  center: 'M4 6h16M7 10h10M4 14h16M7 18h10',
  right: 'M4 6h16M10 10h10M4 14h16M10 18h10',
  none: 'M4 6h16M4 10h16M4 14h16M4 18h16',
  above: 'M4 13h16v7H4zM12 3.5v6M9 6.5h6',
  below: 'M4 4h16v7H4zM12 14.5v6M9 17.5h6',
  before: 'M13 4h7v16h-7zM3.5 12h6M6.5 9v6',
  after: 'M4 4h7v16H4zM14.5 12h6M17.5 9v6',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  back: 'M19 12H5M11 6l-6 6 6 6',
  forward: 'M5 12h14M13 6l6 6-6 6',
  trash: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 11v5M13.5 11v5'
};
const SVG = 'http://www.w3.org/2000/svg';
function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'di-icon di-tab-icon');
  const p = document.createElementNS(SVG, 'path'); p.setAttribute('d', PATHS[name]); svg.append(p);
  return svg;
}

/**
 * @param {object} editor  The editor's bridge: { el, root, getText, getSelection, replace, announce, focus }.
 */
export function openTable(editor) {
  const { el } = editor;
  const text = editor.getText(), [selStart, selEnd] = editor.getSelection();
  const existing = tableAt(text, selStart);
  const taken = new Set(findTables(text).filter(x => x.options?.label && !(existing && x.start === existing.start)).map(x => x.options.label));
  const opener = document.activeElement;

  const start = existing ? structuredClone(existing.table) : { header: ['', ''], align: ['', ''], rows: [['', ''], ['', '']] };
  const t = { header: start.header.slice(), align: start.align.slice(), rows: start.rows.map(r => r.slice()) };
  const o = existing?.options ? { ...existing.options, extra: existing.options.extra.slice() } : { label: '', title: '', caption: '', style: '', extra: [] };
  const opened = existing ? text.slice(existing.start, existing.end) : null;
  let focusAt = [0, 0];   // [row, col]; row 0 is the header
  const cols = () => t.header.length;
  const blank = () => Array(cols()).fill('');
  const rowName = r => (r === 0 ? 'the header row' : `row ${r}`);

  // ---------- The fields around the grid: title above, caption below, as the table will be set ----------
  const heading = el('h2', { text: existing ? 'Edit table' : 'Insert a table', id: 'di-tab-title' });
  const field = (id, label, input, hint, cls = '') => el('div', { class: 'di-tab-field ' + cls }, [el('label', { for: id, text: label }), input, hint && el('p', { class: 'hint', id: id + '-hint', text: hint })]);
  const title = el('input', { type: 'text', id: 'di-tab-name', value: o.title, placeholder: 'Such as Themes found by sample size', 'aria-describedby': 'di-tab-name-hint' });
  const caption = el('textarea', { id: 'di-tab-caption', rows: '2', class: 'di-wrap', placeholder: 'What the table shows, where the numbers come from, what abbreviations mean', 'aria-describedby': 'di-tab-caption-hint' });
  caption.value = o.caption;
  const label = el('input', { type: 'text', id: 'di-tab-label', value: o.label.replace(/^tab:/, ''), spellcheck: 'false', autocomplete: 'off', 'aria-describedby': 'di-tab-label-hint' });
  const style = el('select', { id: 'di-tab-style' }, TABLE_STYLES.map(s => el('option', { value: s, text: STYLE_NAMES[s], selected: s === o.style })));

  // ---------- The grid ----------
  const grid = el('table', { class: 'di-tab-grid', 'aria-label': 'The table\'s cells', 'aria-describedby': 'di-tab-keys-hint' });
  const live = el('p', { class: 'di-sr', role: 'status', 'aria-live': 'polite' });
  const say = m => { live.textContent = ''; setTimeout(() => { live.textContent = m; }, 30); };
  const btn = (cls, iconName, labelText, fn, extra = {}) => {
    const b = el('button', { type: 'button', class: cls, 'aria-label': labelText, title: extra.title || labelText, ...extra.attrs });
    b.append(...[].concat(iconName).map(icon));
    if (fn) b.addEventListener('click', e => { e.preventDefault(); fn(e); });
    return b;
  };

  // What the menus and handles do. Each changes the table, says what happened, and puts the cursor somewhere sensible.
  const act = {
    insertRow(at, from) {   // at: the body index the new row takes (0 = first under the header)
      t.rows.splice(at, 0, blank());
      focusAt = [at + 1, focusAt[1]];
      redraw(true); say(`Row added ${from}. The table has ${t.rows.length} row${t.rows.length === 1 ? '' : 's'} under the header.`);
    },
    deleteRow(r) {
      if (r === 0) return say('The header row stays.');
      t.rows.splice(r - 1, 1);
      focusAt = [Math.min(r, t.rows.length), focusAt[1]];
      redraw(true); say(`Row ${r} deleted.`);
    },
    moveRow(r, d) {
      const to = r + d;
      if (r === 0 || to < 1 || to > t.rows.length) return;
      const [x] = t.rows.splice(r - 1, 1); t.rows.splice(to - 1, 0, x);
      focusAt = [to, focusAt[1]];
      redraw(true); say(`Row moved ${d < 0 ? 'up' : 'down'}; it is now row ${to}.`);
    },
    insertCol(at, from) {
      t.header.splice(at, 0, ''); t.align.splice(at, 0, ''); t.rows.forEach(r => r.splice(at, 0, ''));
      focusAt = [0, at];
      redraw(true); say(`Column added ${from}; the cursor is in its heading. The table has ${cols()} columns.`);
    },
    deleteCol(c) {
      if (cols() < 2) return say('A table keeps at least one column.');
      t.header.splice(c, 1); t.align.splice(c, 1); t.rows.forEach(r => r.splice(c, 1));
      focusAt = [focusAt[0], Math.min(c, cols() - 1)];
      redraw(true); say(`Column ${c + 1} deleted.`);
    },
    moveCol(c, d) {
      const to = c + d;
      if (to < 0 || to >= cols()) return;
      for (const r of [t.header, t.align, ...t.rows]) { const [x] = r.splice(c, 1); r.splice(to, 0, x); }
      focusAt = [focusAt[0], to];
      redraw(true); say(`Column moved ${d < 0 ? 'left' : 'right'}; it is now column ${to + 1}.`);
    },
    align(c, a) {
      t.align[c] = t.align[c] === a ? '' : a;
      redraw(false);
      say(t.align[c] ? `Column ${c + 1} aligned ${ALIGN_NAMES[a].toLowerCase()}.` : `Column ${c + 1} back to the usual alignment.`);
    }
  };

  // ---------- Row and column menus: one popup, built for the row or column it's opened on ----------
  const pop = el('div', { class: 'di-menu di-tab-pop', role: 'menu', hidden: true });
  let popReturn = null;
  const item = (iconName, text, fn, disabled = false) => {
    const b = el('button', { type: 'button', role: 'menuitem', tabindex: '-1', disabled }, [icon(iconName), el('span', { text })]);
    b.querySelector('svg').classList.add('di-mi-icon');
    b.addEventListener('click', e => { e.preventDefault(); closePop(false); fn(); });
    return b;
  };
  const rule = () => el('div', { role: 'separator' });
  function openPop(kind, i, anchor, back) {
    pop.textContent = '';
    if (kind === 'row') {
      pop.setAttribute('aria-label', i === 0 ? 'Header row' : `Row ${i}`);
      pop.append(...[
        i > 0 && item('above', 'Insert a row above', () => act.insertRow(i - 1, `above row ${i}`)),
        item('below', 'Insert a row below', () => act.insertRow(i, `below ${rowName(i)}`)),
        i > 0 && rule(),
        i > 0 && item('up', 'Move up', () => act.moveRow(i, -1), i === 1),
        i > 0 && item('down', 'Move down', () => act.moveRow(i, 1), i === t.rows.length),
        i > 0 && rule(),
        i > 0 && item('trash', 'Delete row', () => act.deleteRow(i))].filter(Boolean));
    } else {
      pop.setAttribute('aria-label', `Column ${i + 1}`);
      const group = el('div', { class: 'di-tab-aligns', role: 'group', 'aria-label': 'Alignment' });
      for (const a of ['left', 'center', 'right']) {
        const b = el('button', { type: 'button', role: 'menuitemradio', tabindex: '-1', 'aria-checked': String(t.align[i] === a),
          'aria-label': `Align ${ALIGN_NAMES[a].toLowerCase()}`, title: `Align ${ALIGN_NAMES[a].toLowerCase()} (again for the usual)` }, [icon(a)]);
        b.addEventListener('click', e => {
          e.preventDefault(); act.align(i, a);
          group.querySelectorAll('[role=menuitemradio]').forEach(x => x.setAttribute('aria-checked', String(x === b && t.align[i] === a)));
        });
        group.append(b);
      }
      pop.append(el('div', { class: 'di-tab-pop-label', text: 'Alignment', 'aria-hidden': 'true' }), group, rule(),
        item('before', 'Insert a column left', () => act.insertCol(i, `left of column ${i + 1}`)),
        item('after', 'Insert a column right', () => act.insertCol(i + 1, `right of column ${i + 1}`)),
        rule(),
        item('back', 'Move left', () => act.moveCol(i, -1), i === 0),
        item('forward', 'Move right', () => act.moveCol(i, 1), i === cols() - 1),
        rule(),
        item('trash', 'Delete column', () => act.deleteCol(i), cols() < 2));
    }
    popReturn = back;
    pop.hidden = false;
    anchor.setAttribute('aria-expanded', 'true');
    pop.anchorEl = anchor;
    // Kept inside the dialog (which clips what overflows it), below the button or else above it.
    const r = anchor.getBoundingClientRect(), d = dialog.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = Math.max(d.left + 8, Math.min(r.left, d.right - w - 8)) + 'px';
    pop.style.top = (r.bottom + h + 8 > d.bottom ? Math.max(d.top + 8, r.top - h - 4) : r.bottom + 4) + 'px';
    popItems()[0]?.focus();
  }
  const popItems = () => [...pop.querySelectorAll('button:not([disabled])')];
  function closePop(restore = true) {
    if (pop.hidden) return;
    pop.hidden = true;
    pop.anchorEl?.setAttribute('aria-expanded', 'false');
    if (restore && popReturn) cellAt(...popReturn)?.focus();
  }
  pop.addEventListener('keydown', e => {
    const items = popItems(), i = items.indexOf(document.activeElement);
    const inGroup = document.activeElement?.getAttribute('role') === 'menuitemradio';
    let to = null;
    if (e.key === 'ArrowDown') to = items[(i + 1) % items.length];
    else if (e.key === 'ArrowUp') to = items[(i - 1 + items.length) % items.length];
    else if (e.key === 'Home') to = items[0];
    else if (e.key === 'End') to = items[items.length - 1];
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && inGroup) {
      const g = [...pop.querySelectorAll('[role=menuitemradio]')], j = g.indexOf(document.activeElement);
      to = g[(j + (e.key === 'ArrowRight' ? 1 : -1) + g.length) % g.length];
    } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); return; }
    else if (e.key === 'Tab') { e.preventDefault(); closePop(); return; }
    if (to) { e.preventDefault(); to.focus(); }
  });

  // The cell a menu returns to, and the menus a cell opens from the keyboard.
  const cellAt = (r, c) => grid.querySelector(`input[data-r="${r}"][data-c="${c}"]`);
  // `back` is the [row, column] of the cell to return to: the grid is redrawn as the table changes.
  const rowMenu = (r, back) => openPop('row', r, grid.querySelector(`.di-tab-rmenu[data-r="${r}"]`), back);
  const colMenu = (c, back) => openPop('col', c, grid.querySelector(`.di-tab-cmenu[data-c="${c}"]`), back);

  // Right-click in a cell opens its row's menu, as spreadsheets do (the ▾ buttons and Alt+R / Alt+C do the same).
  grid.addEventListener('contextmenu', e => {
    const input = e.target.closest && e.target.closest('input[data-r]');
    if (!input) return;
    e.preventDefault();
    rowMenu(Number(input.dataset.r), [Number(input.dataset.r), Number(input.dataset.c)]);
  });
  function redraw(moveFocus) {
    grid.textContent = '';
    // Over each column: its menu (a ▾, as in Google Sheets and Excel; the same for rows) and, on its right edge, a "+" that adds a column there.
    const colbar = el('tr', { class: 'di-tab-colbar' }, [el('td', { class: 'di-tab-corner' }),
      ...t.header.map((_, c) => el('td', { class: 'di-tab-cbar', 'data-c': c }, [
        btn('di-tab-cmenu', 'caret', `Column ${c + 1} options`, () => colMenu(c, [focusAt[0], c]),
          { title: `Column ${c + 1}: alignment, insert, move, delete (${ALT}C)`, attrs: { tabindex: '-1', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-c': c } }),
        btn('di-tab-ins di-tab-ins-col' + (c === cols() - 1 ? ' di-tab-ins-end' : ''), 'plus', c === cols() - 1 ? 'Add a column at the end' : `Insert a column after column ${c + 1}`,
          () => act.insertCol(c + 1, c === cols() - 1 ? 'at the end' : `after column ${c + 1}`), { attrs: { tabindex: '-1' } })]))]);
    const row = (cells, r) => el('tr', { 'data-r': r }, [
      el(r === 0 ? 'th' : 'td', { class: 'di-tab-rbar' }, [
        btn('di-tab-rmenu', 'caret', r === 0 ? 'Header row options' : `Row ${r} options`, () => rowMenu(r, [r, Math.min(focusAt[1], cols() - 1)]),
          { title: `${r === 0 ? 'Header row' : 'Row ' + r}: insert, move, delete (${ALT}R)`, attrs: { tabindex: '-1', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-r': r } }),
        btn('di-tab-ins di-tab-ins-row' + (r === t.rows.length ? ' di-tab-ins-end' : ''), 'plus', r === t.rows.length ? 'Add a row at the end' : `Insert a row below ${rowName(r)}`,
          () => act.insertRow(r, r === t.rows.length ? 'at the end' : `below ${rowName(r)}`), { attrs: { tabindex: '-1' } })]),
      ...cells.map((v, c) => {
        const input = el('input', { type: 'text', value: v, 'data-r': r, 'data-c': c, class: t.align[c] ? 'di-al-' + t.align[c] : null,
          'aria-label': r === 0 ? `Column ${c + 1} heading` : `Row ${r}, column ${c + 1}` });
        input.addEventListener('focus', () => { focusAt = [r, c]; mark(); });
        input.addEventListener('input', () => { (r === 0 ? t.header : t.rows[r - 1])[c] = input.value; draw(); });
        input.addEventListener('paste', e => paste(e, r, c));
        input.addEventListener('keydown', e => keys(e, r, c));
        return el(r === 0 ? 'th' : 'td', { class: 'di-tab-cell' }, [input]);
      })]);
    grid.append(el('thead', {}, [colbar, row(t.header, 0)]), el('tbody', {}, t.rows.map((cells, i) => row(cells, i + 1))));
    draw(); mark();
    if (moveFocus && dialog.open) cellAt(...focusAt)?.focus();
  }
  // The row and column the cursor is in show their menus and handles, so they can be found.
  function mark() {
    grid.querySelectorAll('.di-tab-cur').forEach(n => n.classList.remove('di-tab-cur'));
    grid.querySelector(`.di-tab-cbar[data-c="${focusAt[1]}"]`)?.classList.add('di-tab-cur');
    grid.querySelector(`tr[data-r="${focusAt[0]}"] > .di-tab-rbar`)?.classList.add('di-tab-cur');
    // How tall and wide the grid is, for the line that shows where a "+" will insert.
    grid.style.setProperty('--di-tab-h', grid.offsetHeight + 'px');
    grid.style.setProperty('--di-tab-w', grid.offsetWidth + 'px');
  }
  // A paste of several cells (from a spreadsheet: tabs and lines) fills the grid from here, growing it as needed.
  function paste(e, r, c) {
    const s = e.clipboardData?.getData('text/plain') || '';
    if (!/[\t\n]/.test(s.replace(/\n$/, ''))) return;   // one cell's worth: the ordinary paste
    e.preventDefault();
    const cells = parsePastedGrid(s), wide = Math.max(...cells.map(x => x.length));
    const was = [cols(), t.rows.length];
    while (cols() < c + wide) { t.header.push(''); t.align.push(''); t.rows.forEach(x => x.push('')); }
    cells.forEach((line, i) => {
      const rr = r + i;
      while (t.rows.length < rr) t.rows.push(blank());
      line.forEach((v, j) => { (rr === 0 ? t.header : t.rows[rr - 1])[c + j] = v; });
    });
    redraw(true);
    const grew = [cols() > was[0] && `${cols() - was[0]} column${cols() - was[0] === 1 ? '' : 's'}`, t.rows.length > was[1] && `${t.rows.length - was[1]} row${t.rows.length - was[1] === 1 ? '' : 's'}`].filter(Boolean);
    say(`Pasted ${cells.length} row${cells.length === 1 ? '' : 's'} of ${wide} cell${wide === 1 ? '' : 's'}${grew.length ? `; added ${grew.join(' and ')}` : ''}.`);
  }
  // Tab and Shift+Tab move between cells (Tab in the last cell adds a row); Enter goes down a row (adding one at the
  // end), Shift+Enter up; Up and Down move between rows; Alt+R and Alt+C (or the menu key) open the row's and the
  // column's menus.
  function keys(e, r, c) {
    const go = (rr, cc) => { const n = cellAt(rr, cc); if (n) { e.preventDefault(); n.focus(); n.select(); return true; } return false; };
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyR' || e.code === 'KeyC')) { e.preventDefault(); (e.code === 'KeyR' ? rowMenu(r, [r, c]) : colMenu(c, [r, c])); return; }
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); rowMenu(r, [r, c]); return; }
    if (e.key === 'Tab' && !e.shiftKey && r === t.rows.length && c === cols() - 1) { e.preventDefault(); act.insertRow(t.rows.length, 'at the end'); focusAt = [t.rows.length, 0]; cellAt(...focusAt)?.focus(); return; }
    if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (e.shiftKey) { go(r - 1, c); return; }
      if (r === t.rows.length) { act.insertRow(t.rows.length, 'at the end'); return; }
      go(r + 1, c); return;
    }
    if (e.key === 'ArrowDown' && !e.altKey) go(r + 1, c);
    else if (e.key === 'ArrowUp' && !e.altKey) go(r - 1, c);
  }

  // Rows and columns are added at the end with the same "+" handles as anywhere (after the last row, after the last
  // column; those two stay faintly shown), and from the keyboard with Tab or Enter at the end, or the menus.
  const area = el('div', { class: 'di-tab-area' }, [el('div', { class: 'di-tab-scroll' }, [grid])]);

  const keyList = [
    ['Tab, Shift+Tab', 'next or previous cell; Tab in the last cell adds a row'],
    ['Enter, Shift+Enter', 'the cell below or above; Enter on the last row adds a row'],
    ['↑ ↓', 'the cell above or below'],
    [`${ALT}R, or the menu key`, 'the row\'s menu: insert above or below (on the last row, a row at the end), move, delete'],
    [`${ALT}C`, 'the column\'s menu: alignment, insert left or right (in the last column, a column at the end), move, delete'],
    ['Esc', 'close a menu (back to the cell), or the dialog']];
  const help = el('details', { class: 'di-tab-keys' }, [el('summary', { text: 'Keys' }),
    el('dl', {}, keyList.flatMap(([k, v]) => [el('dt', {}, [el('kbd', { text: k })]), el('dd', { text: v })]))]);

  // ---------- What it writes ----------
  const out = el('code', { class: 'di-code' });
  const problem = el('p', { class: 'di-error', role: 'alert' });
  const cancel = el('button', { type: 'button', class: 'di-quiet', text: 'Cancel' });
  const save = el('button', { type: 'submit', class: 'di-primary', text: existing ? 'Save' : 'Insert' });
  const options = () => ({ ...o, label: label.value.trim() ? 'tab:' + label.value.trim() : '', title: title.value.trim().replace(/\s+/g, ' '), caption: caption.value.trim().replace(/\s*\n\s*/g, ' '), style: style.value });
  const written = () => writeTableBlock(options(), t);
  // Nothing changed is judged by what the table holds, not how its Markdown is spaced: opening a hand-typed table and
  // saving nothing never rewrites it.
  const state = () => JSON.stringify([t, options()]);
  const before = state();
  function check() {
    const name = label.value.trim();
    if (name && !TABLE_LABEL.test('tab:' + name)) return 'A label uses lowercase letters, digits, and hyphens, such as themes.';
    if (name && taken.has('tab:' + name)) return `tab:${name} is already used in this article. Choose another label.`;
    if (!t.header.some(Boolean) && !t.rows.some(r => r.some(Boolean))) return 'Type something in the table first.';
    return '';
  }
  function draw() {
    out.textContent = written();
    const same = existing && state() === before;
    if (same) { save.setAttribute('aria-disabled', 'true'); save.title = 'Nothing changed yet'; }
    else { save.removeAttribute('aria-disabled'); save.removeAttribute('title'); }
    problem.textContent = '';
  }
  for (const x of [title, caption, label]) x.addEventListener('input', draw);
  // With no label, one made from the title shows greyed in the box, as a suggestion: it is never written unless typed.
  const suggest = () => { const s = suggestLabel(title.value, taken); label.placeholder = s || 'such as themes'; };
  title.addEventListener('input', suggest); suggest();
  style.addEventListener('change', draw);

  const form = el('form', { method: 'dialog', class: 'di-tab-form' }, [heading,
    el('p', { class: 'hint', id: 'di-tab-keys-hint', text: `Type in the cells, or paste cells straight from Excel, Google Sheets, or Numbers. Point between rows or columns, or past the last one, for a +; each row and column has a menu (${ALT}R, ${ALT}C).` }),
    field('di-tab-name', 'Title', title, 'Above the table, after its number: “Table 1. Themes found by sample size.”', 'di-tab-wide'),
    area,
    field('di-tab-caption', 'Caption', caption, 'Under the table: what it shows and where it comes from. May hold citations and maths.', 'di-tab-wide'),
    el('div', { class: 'di-tab-meta' }, [
      field('di-tab-label', 'Label, to refer to it', el('div', { class: 'di-eq-label' }, [el('span', { text: 'tab:', 'aria-hidden': 'true' }), label]),
        'A table with a title is numbered on its own (Table 1, Table 2, apart from figures). A label is needed only to refer to it: {ref tab:themes}.'),
      field('di-tab-style', 'Style', style)]),
    help, live, pop,
    el('details', { class: 'di-tab-written' }, [el('summary', { text: 'What it writes' }), out]),
    problem, el('div', { class: 'di-actions' }, [cancel, save])]);
  const dialog = el('dialog', { class: 'di-dialog di-table-dialog', 'aria-labelledby': 'di-tab-title' }, [form]);
  editor.root.append(dialog);

  const close = () => { dialog.close(); dialog.remove(); if (opener?.isConnected) opener.focus(); else editor.focus(); };
  cancel.addEventListener('click', close);
  dialog.addEventListener('cancel', e => { e.preventDefault(); if (!pop.hidden) { closePop(); return; } close(); });
  // A click anywhere but the open menu (or the button that opened it) closes it.
  dialog.addEventListener('mousedown', e => { if (!pop.hidden && !pop.contains(e.target) && !pop.anchorEl?.contains(e.target)) closePop(false); });
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (save.getAttribute('aria-disabled') === 'true') { problem.textContent = 'Nothing changed yet.'; return; }
    const p = check(); if (p) { problem.textContent = p; return; }
    let md = written();
    const now = editor.getText();
    if (existing) {
      if (now.slice(existing.start, existing.end) !== opened) { problem.textContent = 'The article changed while this was open. Cancel and try again.'; return; }
      dialog.close(); dialog.remove();
      editor.replace(existing.start, existing.end, md, [md.length, md.length]);
    } else {
      const pre = now.slice(0, selStart), post = now.slice(selEnd);   // a table is a paragraph of its own
      md = (pre && !/\n\n$/.test(pre) ? (/\n$/.test(pre) ? '\n' : '\n\n') : '') + md + (post && !/^\n\n/.test(post) ? (/^\n/.test(post) ? '\n' : '\n\n') : '\n');
      dialog.close(); dialog.remove();
      editor.replace(selStart, selEnd, md, [md.length, md.length]);
    }
    editor.announce(`Table ${existing ? 'saved' : 'inserted'}${label.value.trim() ? `, labelled tab:${label.value.trim()}` : ''}.`);
  });

  redraw(false);
  dialog.showModal();
  mark();
  (cellAt(0, 0) || title).focus();
}
