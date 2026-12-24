// draft.inator: confirming probable captions after Import a file. A paper that sets its figures by hand (a bold
// "Figure 2" line, an italic title, the picture, an italic legend; no Word Caption style or SEQ field) comes in with
// its captions as text, since nothing marks them as captions for sure (src/editor/docx.js names them under "To
// check"). Here a person confirms each one: the dialog shows the picture (or the table) beside the paragraphs proposed
// as its caption, ticked as the layout suggests, and nothing moves until they click Attach (or Attach all as shown).
//
// The pure part (no DOM) reads the editor's current text, so the review can be reopened later and shows only what is
// still there: proposeCaptions(text, { seed, figure }) lists the items, captionFor(item, choice) says what the caption
// (or a table's title and caption) will be, and attachCaption(text, item, choice, figure) makes the edit: the chosen
// paragraphs leave the text and go into the figure's caption:, or the table's title: and caption:, every other option
// in the tag kept as written. openCaptionReview(editor) draws the dialog. No inline handlers, no inline styles.
import { findTables, parseTableOptions, writeTableOptions, isNumbered } from './tables.js';

const LEAD = /^\s*([*_]{0,3})\s*(Figure|Fig\.|Fig|Table)\s+(\d+)\b/i;
const FIGURE_LINE = /^\{figure\s[^\n]*\}$/;
const LABEL = /^[a-z][a-z0-9]*:[a-z0-9][a-z0-9_-]*$/;

/**
 * The text's paragraphs (runs of lines between blank lines), each with what it is: 'figure' (a {figure …} line),
 * 'table', 'heading', 'list', 'block' (anything else the editor sets apart: a marker line, maths, code, a quote, a
 * footnote), or 'text'.
 * @returns {Array<{ start: number, end: number, text: string, kind: string }>}
 */
export function paragraphs(text) {
  const out = [], tables = findTables(text), lines = text.split('\n');
  let at = 0, from = -1, to = -1;
  const close = () => {
    if (from < 0) return;
    const start = from, end = to, t = text.slice(start, end);
    from = -1;
    const table = tables.find(x => x.start < end && x.end > start);
    if (table) {   // a wrapped table's lines can hold a blank line only inside {table}…{/table}: one paragraph
      const last = out[out.length - 1];
      if (last && last.table === table) { last.end = Math.max(last.end, end); last.text = text.slice(last.start, last.end); return; }
      const s0 = Math.min(start, table.start), e0 = Math.max(end, table.end);
      out.push({ start: s0, end: e0, text: text.slice(s0, e0), kind: 'table', table });
      return;
    }
    const kind = FIGURE_LINE.test(t.trim()) ? 'figure'
      : /^#{1,6}\s/.test(t) ? 'heading'
      : /^\s*([-*+]|\d+[.)])\s/.test(t) ? 'list'
      : /^\s*(\{|\$\$|```|~~~|>|\[\^[^\]]+\]:|<)/.test(t) ? 'block'
      : 'text';
    out.push({ start, end, text: t, kind });
  };
  for (const line of lines) {
    if (!line.trim()) close();
    else { if (from < 0) from = at; to = at + line.length; }
    at += line.length + 1;
  }
  close();
  return out;
}

// A paragraph wholly in emphasis (*…*, **…**, _…_): the paper's styling of a caption as a whole, not words stressed.
const wrapped = s => { const m = /^([*_]{1,3})(?![\s*_])([\s\S]*?\S)\1$/.exec(s.trim()); return m && !m[2].includes(m[1]) ? m : null; };
export const unwrap = s => { const t = s.trim().replace(/\s*\n\s*/g, ' '), m = wrapped(t); return m ? m[2] : t; };

/** A caption's leading "Figure 2." (or "Fig. 2:", "**Table 3.**"), taken off; emphasis around it alone goes with it. */
export function stripNumber(s) {
  const m = /^([*_]{0,3})\s*(?:Figure|Fig\.|Fig|Table)\s+\d+\s*([.:–—-])?\s*/i.exec(s);
  if (!m) return s;
  let rest = s.slice(m[0].length);
  if (m[1]) {
    const close = new RegExp('^' + m[1].replace(/[*]/g, '\\*') + '\\s*([.:–—-]\\s*)?');
    const c = close.exec(rest);
    rest = c ? rest.slice(c[0].length) : m[1] + rest;   // "**Figure 1 Title**" keeps its "**" round the title
  }
  return rest.trim();
}

// Paragraphs joined into one caption: a full stop between two when the first doesn't end in its own punctuation.
function join(pieces) {
  return pieces.reduce((out, p) => (!out ? p : out + (/[.:;!?…]["'”’)\]]*$/.test(out) ? ' ' : '. ') + p), '');
}

// A brace that doesn't close (or close what it opens) would split the tag the caption goes into.
function loneBrace(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth < 0) return true;
  }
  return depth !== 0;
}

/**
 * The probable captions still in the text, one item per figure (or table).
 * @param {string} text  The editor's text.
 * @param {{ seed: { figures?: string[], tables?: string[] }, figure: { parse: Function, build: Function },
 *   left?: Set<string> }} options  `seed`: the pictures' paths and the tables' Markdown the import named as having a
 *   probable caption (nothing else is proposed); `figure`: the Figure block's parse and build; `left`: items a person
 *   chose to leave as text (their keys).
 * @returns {Array<object>} items: { key, kind, targets: [{ start, end, path?, data?, options?, inner?, ordinal }],
 *   target (index of the suggested one), paras: [{ start, end, text, role, checked }], written (the number the text
 *   gives), labelled (a figure that already has a label), number (the editor's number for it, when it gets one),
 *   alt (the picture's alt text), blocked (why it can't be attached here, or '') }
 */
export function proposeCaptions(text, { seed = {}, figure, left = new Set() } = {}) {
  const ps = paragraphs(text);
  const figPaths = new Set(seed.figures || []), tableMds = new Set((seed.tables || []).map(s => s.trim()));
  // Every figure and table, numbered in order; the seeded ones without a caption (title) are what can take one.
  let fOrd = 0, tOrd = 0;
  const seen = {};
  ps.forEach((p, i) => {
    p.i = i;
    if (p.kind === 'figure') {
      p.ordinal = ++fOrd;
      try { p.data = figure.parse(p.text.trim().slice(8, -1)); } catch { p.data = null; }
      const path = p.data?.src;
      seen[path] = (seen[path] || 0) + 1;
      p.key = `figure:${path}#${seen[path]}`;
      p.open = !!p.data && figPaths.has(path) && !p.data.caption;
    } else if (p.kind === 'table') {
      p.ordinal = ++tOrd;
      const inner = text.slice(p.table.inner.start, p.table.inner.end).trim();
      seen[inner] = (seen[inner] || 0) + 1;
      p.key = `table:${inner}#${seen[inner]}`;
      p.open = tableMds.has(inner) && !p.table.options?.title;
    }
  });
  const kindOf = p => (p.kind === 'figure' ? 'figure' : p.kind === 'table' ? 'table' : null);
  const leadOf = p => {
    if (p.kind !== 'text') return null;
    const m = LEAD.exec(p.text);
    return m ? { kind: /^t/i.test(m[2]) ? 'table' : 'figure', number: +m[3] } : null;
  };
  const isText = p => p && p.kind === 'text' && !leadOf(p);
  // Each lead ("Figure 2" …) and the figures (tables) it could belong to: just after it (perhaps with one paragraph,
  // a title, between), or just before it.
  const leads = [];
  ps.forEach((p, i) => {
    const lead = leadOf(p);
    if (!lead) return;
    const cands = [];
    for (const d of [1, 2, -1, -2]) {
      const t = ps[i + d];
      if (!t || kindOf(t) !== lead.kind || !t.open) continue;
      if (Math.abs(d) === 2 && !isText(ps[i + d / 2])) continue;
      cands.push({ t, d });
    }
    if (cands.length) leads.push({ p, lead, cands });
  });
  // Settle whose each lead is: the only one; else the one whose place matches the number ("Figure 2" by the second
  // figure); else the nearer. Two equally likely stay a choice for the person, suggesting the paper's usual side.
  const sideOf = {};
  const settle = (l, c) => { l.chosen = c; sideOf[l.lead.kind] = (sideOf[l.lead.kind] || 0) + Math.sign(c.d); };
  for (const l of leads) {
    if (l.cands.length === 1) { settle(l, l.cands[0]); continue; }
    const byNumber = l.cands.filter(c => c.t.ordinal === l.lead.number);
    if (byNumber.length === 1) { settle(l, byNumber[0]); continue; }
    const near = Math.min(...l.cands.map(c => Math.abs(c.d))), nearest = l.cands.filter(c => Math.abs(c.d) === near);
    if (nearest.length === 1) settle(l, nearest[0]);
    else l.nearest = nearest;
  }
  // A figure two leads settled on keeps the better one (its number, then the nearer); the other stays text.
  const owner = new Map();
  for (const l of leads.filter(x => x.chosen)) {
    const t = l.chosen.t, had = owner.get(t);
    const score = x => (x.chosen.t.ordinal === x.lead.number ? 10 : 0) - Math.abs(x.chosen.d);
    if (!had || score(l) > score(had)) owner.set(t, l);
  }
  const used = new Set();
  const items = [];
  for (const [t, l] of owner) {
    const i = l.p.i, d = l.chosen.d, paras = [];
    const add = (p, role, checked) => { if (p && !used.has(p)) { used.add(p); paras.push({ start: p.start, end: p.end, text: p.text, role, checked }); } };
    add(l.p, 'number', true);
    // Settled by its number, but a figure as near on the other side is free too: the person still chooses, and only
    // the number line is proposed (what else belongs depends on whose it is).
    const alts = l.cands.filter(c => Math.abs(c.d) === Math.abs(d) && c.t !== t && !owner.has(c.t)).map(c => c.t);
    if (alts.length) {
      const targets = [t, ...alts].sort((a, b) => a.start - b.start);
      used.add(l.p);
      items.push(item(t, targets, targets.indexOf(t), l, paras));
      continue;
    }
    if (d === 2) add(ps[i + 1], 'title', true);   // between the number and the picture: its title
    if (d === -2) add(ps[i - 1], 'legend', !!wrapped(ps[i - 1].text));
    // After the picture (caption above it) or after the number (caption below it): a legend, ticked when it is set
    // in emphasis like a caption, or when it is all that stands before the next figure (its number line) or the end;
    // more paragraphs in emphasis after it are offered too, unticked.
    let j = d > 0 ? t.i + 1 : i + 1;
    if (isText(ps[j])) {
      const next = ps[j + 1], closes = !next || !!leadOf(next) || !!kindOf(next);
      add(ps[j], d > 0 ? 'legend' : 'title', !!wrapped(ps[j].text) || closes);
      for (let k = 1; k <= 2 && isText(ps[j + k]) && wrapped(ps[j + k].text) && wrapped(ps[j + k - 1].text); k++) add(ps[j + k], 'legend', false);
    }
    paras.sort((a, b) => a.start - b.start);
    used.add(l.p);
    items.push(item(t, [t], 0, l, paras));
  }
  for (const l of leads.filter(x => !x.chosen && !used.has(x.p))) {
    const targets = l.nearest.map(c => c.t).filter(t => !owner.has(t));
    if (!targets.length) continue;
    const usual = Math.sign(sideOf[l.lead.kind] || 0) || -1;   // captions under their pictures, unless the paper says otherwise
    const pick = Math.max(0, l.nearest.findIndex(c => Math.sign(c.d) === usual && targets.includes(c.t)));
    const paras = [{ start: l.p.start, end: l.p.end, text: l.p.text, role: 'number', checked: true }];
    if (Math.abs(l.nearest[0].d) === 2) for (const c of l.nearest) { const b = ps[l.p.i + c.d / 2]; paras.push({ start: b.start, end: b.end, text: b.text, role: 'title', checked: true }); }
    paras.sort((a, b) => a.start - b.start);
    items.push(item(l.nearest[pick].t, targets, Math.max(0, targets.indexOf(l.nearest[pick].t)), l, paras));
  }
  function item(t, targets, target, l, paras) {
    const kind = kindOf(t);
    const tg = targets.map(x => (kind === 'figure'
      ? { start: x.start, end: x.end, path: x.data.src, data: x.data, ordinal: x.ordinal, key: x.key, labelled: LABEL.test(x.data.label || '') }
      : { start: x.start, end: x.end, options: x.table.options, inner: x.table.inner, table: x.table.table, ordinal: x.ordinal, key: x.key }));
    return { key: t.key, kind, targets: tg, target, paras, written: l.lead.number, alt: kind === 'figure' ? t.data.alt || '' : '', labelled: kind === 'figure' && LABEL.test(t.data.label || '') };
  }
  // The editor's numbers: figures with a label, in order; tables with a title or a label, in order (a table given a
  // title here becomes numbered).
  const labelledBefore = at => ps.filter(p => p.kind === 'figure' && p.start < at && p.data && LABEL.test(p.data.label || '')).length;
  const numberedBefore = at => findTables(text).filter(x => x.start < at && isNumbered(x)).length;
  return items.filter(x => !left.has(x.key)).sort((a, b) => a.paras[0].start - b.paras[0].start).map(x => {
    for (const t of x.targets) t.number = x.kind === 'figure' ? labelledBefore(t.start) + 1 : numberedBefore(t.start) + 1;
    x.number = x.targets[x.target].number;
    x.blocked = loneBrace(x.paras.map(p => p.text).join(' ')) ? 'its text has a brace that doesn\'t close, which would break the tag: attach it with Figure by hand' : '';
    return x;
  });
}

/** A label for a figure that has none: fig:N (Word's number) unless taken, then fig:N-2, … */
export function suggestFigureLabel(text, n, figure) {
  const taken = new Set();
  for (const m of text.matchAll(/^\{figure\s[^\n]*\}$/gm)) { try { const d = figure.parse(m[0].slice(8, -1)); if (d.label) taken.add(d.label); } catch { /* not ours */ } }
  for (const m of text.matchAll(/\{#([a-z][a-z0-9]*:[a-z0-9][a-z0-9_-]*)\}|label:([a-z][a-z0-9]*:[a-z0-9][a-z0-9_-]*)/g)) taken.add(m[1] || m[2]);
  let name = `fig:${n}`, k = 2;
  while (taken.has(name)) name = `fig:${n}-${k++}`;
  return name;
}

/**
 * What attaching will write, for a choice: { caption } for a figure (and `numbered`, `stripped`), or { title, caption }
 * for a table. `choice`: { include: boolean per paragraph (default: as ticked), label: a new figure label or '' }.
 */
export function captionFor(item, choice = {}) {
  const include = choice.include || item.paras.map(p => p.checked);
  const chosen = item.paras.filter((p, i) => include[i]);
  const tgt = item.targets[choice.target ?? item.target];
  if (item.kind === 'figure') {
    const numbered = tgt.labelled || !!choice.label;
    const pieces = chosen.map(p => unwrap(p.text));
    const all = join(pieces);
    const caption = numbered ? join([stripNumber(pieces[0] || ''), ...pieces.slice(1)].filter(Boolean)) : all;
    return { caption, numbered, stripped: numbered && caption !== all };
  }
  // A table: the number line and its title above the table become the title, the rest its caption. Tables with a
  // title are numbered by the editor, so the title loses its "Table 3."
  const top = [], rest = [];
  for (const p of chosen) (p.role === 'legend' ? rest : top).push(unwrap(p.text));
  let title = join([stripNumber(top[0] || ''), ...top.slice(1)].filter(Boolean));
  if (!title && rest.length) title = rest.shift();
  return { title, caption: join(rest), numbered: true, stripped: true };
}

/** In plain words: whether the caption keeps its "Figure 2", and why. */
export function numberNote(item, choice = {}) {
  const N = item.written, tgt = item.targets[choice.target ?? item.target];
  item = { ...item, labelled: tgt.labelled ?? item.labelled, number: tgt.number ?? item.number };
  if (item.kind === 'table') {
    return `The editor numbers a table that has a title, so this one will read “Table ${item.number}.” before its title, and “Table ${N}” comes off the title so it isn't said twice.` +
      (item.number !== N ? ` (The file calls it Table ${N}; in this text it is the ${ordinal(item.number)} numbered table.)` : '');
  }
  if (item.labelled) return `This figure has a label, so the editor numbers it (“Figure ${item.number}.”): “Figure ${N}” comes off the caption so it isn't said twice.`;
  if (choice.label) {
    return `With a label (${choice.label}) the editor numbers this figure itself (“Figure ${item.number}.”), and the text can refer to it with {ref ${choice.label}}: “Figure ${N}” comes off the caption so it isn't said twice.` +
      (item.number !== N ? ` The editor counts only figures with labels, so it would be Figure ${item.number}, not ${N}, unless the figures before it get labels too.` : '');
  }
  return `This figure has no label, so the editor doesn't number it: the caption keeps “Figure ${N}” as written. Tick “Number it” to give it a label; then the editor writes the number and “Figure ${N}” comes off.`;
}
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

/**
 * The edit that attaching makes, on the text the item was read from: the chosen paragraphs leave the text (with the
 * blank line after each), and the figure tag (or the table's {table …} line) gets the caption, every other option kept
 * as written. Paragraphs left unticked stay where they are. Returns { text, start, end, insert }: the new text, and the
 * stretch of the old text replaced by `insert`.
 * @param {string} text
 * @param {object} item  From proposeCaptions(text).
 * @param {{ include?: boolean[], alt?: string, label?: string, target?: number }} choice
 * @param {{ parse: Function, build: Function }} figure
 */
export function attachCaption(text, item, choice = {}, figure) {
  if (item.blocked) throw new Error(item.blocked);
  const include = choice.include || item.paras.map(p => p.checked);
  if (!include.some(Boolean)) throw new Error('Choose at least one paragraph for the caption.');
  const t = item.targets[choice.target ?? item.target];
  let tag;
  if (item.kind === 'figure') {
    const { caption } = captionFor(item, { include, target: choice.target, label: !t.labelled && choice.label });
    const d = { ...t.data, caption };
    if (!d.alt && choice.alt && choice.alt.trim()) d.alt = choice.alt.trim().replace(/\s+/g, ' ');
    if (!t.labelled && choice.label && LABEL.test(choice.label)) d.label = choice.label;
    tag = figure.build(d);
    const back = figure.parse(tag.slice(8, -1));
    if (back.caption !== caption || /\n/.test(tag)) throw new Error('The caption would not read back as written; attach it with Figure by hand.');
  } else {
    const { title, caption } = captionFor(item, { include });
    const o = { ...(t.options || { label: '', title: '', caption: '', style: '', extra: [] }) };
    o.extra = (o.extra || []).slice();
    o.title = title;
    if (caption) o.caption = o.caption ? o.caption + ' ' + caption : caption;
    tag = writeTableOptions(o) + '\n' + text.slice(t.inner.start, t.inner.end) + '\n{/table}';
  }
  // Rebuild the stretch from the first paragraph involved to the last, one blank line between what stays.
  const gone = item.paras.filter((p, i) => include[i]);
  const start = Math.min(t.start, ...gone.map(p => p.start)), end = Math.max(t.end, ...gone.map(p => p.end));
  const keep = paragraphs(text.slice(start, end)).map(p => ({ start: p.start + start, end: p.end + start }))
    .filter(p => !gone.some(g => g.start === p.start));
  const insert = keep.map(p => (p.start === t.start ? tag : text.slice(p.start, p.end))).join('\n\n');
  return { text: text.slice(0, start) + insert + text.slice(end), start, end, insert };
}

/** The import's probable captions as a seed for proposeCaptions: the figures' paths and the tables' Markdown. */
export function seedFrom(probable = []) {
  const figures = new Set(), tables = new Set();
  for (const p of probable) {
    for (const path of p.paths || []) figures.add(path);
    if (p.table) tables.add(p.table.trim());
  }
  return { figures: [...figures], tables: [...tables] };
}

// ---------- The dialog ----------

/**
 * The To check dialog. `editor`: { el, root, getText, replace(start, end, text, detail), undo(), announce, focus,
 * imageURL(path), figure (parse, build), seed, left (a Set, kept between openings), changed() }.
 */
export function openCaptionReview(editor) {
  const { el, root, figure } = editor;
  let items = [], attached = 0;
  const choices = new Map();   // key → { include, alt, label, number, target }, kept while the dialog is open
  const live = el('p', { class: 'di-sr', role: 'status', 'aria-live': 'polite' });
  const say = m => { live.textContent = ''; setTimeout(() => { live.textContent = m; }, 30); };
  const heading = el('h2', { id: 'di-cap-title', text: 'Check the captions' });
  const intro = el('p', { id: 'di-cap-intro', class: 'di-cap-intro' });
  const list = el('div', { class: 'di-cap-list' });
  const allB = el('button', { type: 'button', class: 'di-primary', text: 'Attach all as shown' });
  const closeB = el('button', { type: 'button', class: 'di-quiet', text: 'Close' });
  // Undo, here: the dialog steps aside, the text box undoes its last step (the attaching), and the item comes back.
  const undoB = el('button', { type: 'button', class: 'di-quiet', text: 'Undo', hidden: true });
  const dlg = el('dialog', { class: 'di-dialog di-cap-dialog', 'aria-labelledby': 'di-cap-title', 'aria-describedby': 'di-cap-intro' },
    [heading, intro, list, live, el('div', { class: 'di-actions di-cap-actions' }, [closeB, undoB, allB])]);
  const finish = () => { dlg.close(); dlg.remove(); editor.changed?.(); editor.focus(); };
  closeB.addEventListener('click', finish);
  dlg.addEventListener('cancel', e => { e.preventDefault(); finish(); });

  const choiceOf = it => {
    if (!choices.has(it.key)) choices.set(it.key, { include: it.paras.map(p => p.checked), alt: '', number: false, label: '', target: it.target });
    const c = choices.get(it.key);
    if (c.include.length !== it.paras.length) c.include = it.paras.map(p => p.checked);
    c.label = c.number && !it.targets[c.target].labelled ? suggestFigureLabel(editor.getText(), it.written, figure) : '';
    return c;
  };
  const read = () => proposeCaptions(editor.getText(), { seed: editor.seed, figure, left: editor.left });

  // The edit goes into the text box itself, so the dialog steps aside for it (a modal dialog makes the text inert),
  // and comes back with what is left.
  function edit(fn, focusKey) {
    dlg.close();
    fn();
    draw();
    if (items.length) { dlg.showModal(); focusItem(focusKey); }
    else { dlg.remove(); editor.changed?.(); editor.focus(); }
  }
  function attach(it, quiet) {
    const c = choiceOf(it);
    const r = attachCaption(editor.getText(), it, c, figure);
    editor.replace(r.start, r.end, r.insert, { block: it.kind });
    attached++; undoB.hidden = false;
    if (!quiet) say(`${name(it)}: caption attached. Undo takes it back.`);
  }
  const name = it => `${it.kind === 'figure' ? 'Figure' : 'Table'} ${it.written}`;

  function focusItem(key) {
    const box = list.querySelector(`[data-key="${CSS.escape(key || '')}"]`) || list.querySelector('[data-key]');
    (box?.querySelector('.di-cap-attach') || allB).focus();
  }

  function draw() {
    items = read();
    const n = items.length;
    intro.textContent = n
      ? `The file set ${n === 1 ? 'this caption' : `these ${n} captions`} as ordinary paragraphs, so ${n === 1 ? "it wasn't" : "they weren't"} attached. Tick the paragraphs that belong to each caption, then Attach. Nothing moves until you click, and Undo takes it back.`
      : 'Nothing left to check.';
    allB.textContent = n > 1 ? `Attach all ${n} as shown` : 'Attach as shown';
    allB.hidden = !n;
    list.replaceChildren(...items.map((it, idx) => card(it, idx, n)));
  }

  function card(it, idx, n) {
    const c = choiceOf(it), id = 'di-cap-' + idx;
    const t = it.targets[c.target];
    const box = el('fieldset', { class: 'di-cap-item', 'data-key': it.key });
    box.append(el('legend', { text: `${name(it)} (${idx + 1} of ${n})` }));
    // What it goes with: the picture, or the top of the table.
    let shown;
    if (it.kind === 'figure') {
      const url = editor.imageURL(t.path);
      shown = url ? el('img', { class: 'di-cap-thumb', src: url, alt: t.data.alt ? `The picture: ${t.data.alt}` : `The picture (${t.path.split('/').pop()}), no alt text yet` })
        : el('div', { class: 'di-cap-thumb di-cap-missing', role: 'img', 'aria-label': `The picture ${t.path}, not in this browser`, text: t.path.split('/').pop() });
    } else {
      const tb = el('table', { class: 'di-cap-table', 'aria-label': 'The top of the table' });
      const rows = [t.table.header, ...t.table.rows.slice(0, 2)];
      rows.forEach((r, ri) => tb.append(el('tr', {}, r.slice(0, 4).map(cell => el(ri ? 'td' : 'th', { text: cell.replace(/\\\|/g, '|') })))));
      shown = el('div', { class: 'di-cap-thumb di-cap-tablebox' }, [tb]);
    }
    const side = el('div', { class: 'di-cap-paras' });
    if (it.targets.length > 1) {
      const g = el('div', { class: 'di-cap-which', role: 'radiogroup', 'aria-label': `Which ${it.kind} this caption belongs to` });
      it.targets.forEach((x, ti) => {
        const rid = `${id}-t${ti}`, r = el('input', { type: 'radio', name: `${id}-which`, id: rid });
        r.checked = ti === c.target;
        r.addEventListener('change', () => { c.target = ti; redraw(it); });
        const where = x.start < it.paras[0].start ? 'above' : 'below';
        g.append(el('label', { for: rid, class: 'di-cap-check' }, [r, el('span', { text: `The ${it.kind} ${where} it (${it.kind === 'figure' ? x.path.split('/').pop() : `table ${x.ordinal}`})` })]));
      });
      side.append(el('p', { class: 'hint', text: `It sits between two ${it.kind}s: choose whose caption it is.` }), g);
    }
    side.append(el('p', { class: 'di-cap-say', text: it.paras.length > 1 ? 'Proposed as its caption (tick what belongs):' : 'Proposed as its caption:' }));
    it.paras.forEach((p, pi) => {
      const cid = `${id}-p${pi}`, cb = el('input', { type: 'checkbox', id: cid, 'aria-describedby': `${id}-role${pi}` });
      cb.checked = c.include[pi];
      cb.addEventListener('change', () => { c.include[pi] = cb.checked; update(); });
      const role = { number: 'its number line', title: 'its title', legend: 'its legend' }[p.role];
      side.append(el('label', { for: cid, class: 'di-cap-check di-cap-para' }, [cb, el('span', { class: 'di-cap-text', text: p.text.trim() }),
        el('span', { class: 'di-cap-role', id: `${id}-role${pi}`, text: role })]));
    });
    let altInput = null, numberBox = null;
    if (it.kind === 'figure' && !t.data.alt) {
      altInput = el('input', { type: 'text', id: `${id}-alt`, value: c.alt, autocomplete: 'off', 'aria-describedby': `${id}-alt-hint` });
      altInput.addEventListener('input', () => { c.alt = altInput.value; });
      side.append(el('label', { for: `${id}-alt`, text: 'Alt text (what the picture shows, for people who can\'t see it)' }), altInput,
        el('p', { class: 'hint', id: `${id}-alt-hint`, text: 'The file gave none. You can add it later with Figure.' }));
    }
    if (it.kind === 'figure' && !t.labelled) {
      numberBox = el('input', { type: 'checkbox', id: `${id}-num` });
      numberBox.checked = c.number;
      numberBox.addEventListener('change', () => { c.number = numberBox.checked; choiceOf(it); update(); });
      side.append(el('div', { class: 'di-cap-check di-cap-number' }, [numberBox, el('label', { for: `${id}-num`, text: 'Number it (give it a label, so the editor writes “Figure N.” and the text can refer to it)' })]));
    }
    const note = el('p', { class: 'hint di-cap-note', id: `${id}-note` });
    const out = el('p', { class: 'di-cap-out', id: `${id}-out` });
    const attachB = el('button', { type: 'button', class: 'di-primary di-cap-attach', text: 'Attach', 'aria-describedby': `${id}-out` });
    const leaveB = el('button', { type: 'button', class: 'di-quiet di-cap-leave', text: 'Leave as text' });
    const blocked = it.blocked ? el('p', { class: 'di-error', text: `Can't attach here: ${it.blocked}.` }) : null;
    side.append(...[el('div', { class: 'di-cap-will' }, [el('strong', { text: 'It will read: ' }), out]), note, blocked,
      el('div', { class: 'di-actions di-cap-buttons' }, [leaveB, attachB])].filter(Boolean));
    box.append(el('div', { class: 'di-cap-body' }, [shown, side]));
    function update() {
      const cap = captionFor(it, c);
      const none = !c.include.some(Boolean);
      if (it.kind === 'figure') out.textContent = none ? '(nothing ticked)' : (cap.numbered ? `Figure ${t.number}. ` : '') + cap.caption;
      else out.textContent = none ? '(nothing ticked)' : `Table ${t.number}. ${cap.title}` + (cap.caption ? ` (above it); under it: ${cap.caption}` : '');
      note.textContent = numberNote(it, c);
      if (none || it.blocked) attachB.setAttribute('aria-disabled', 'true'); else attachB.removeAttribute('aria-disabled');
    }
    update();
    attachB.addEventListener('click', () => {
      if (attachB.getAttribute('aria-disabled') === 'true') { say(it.blocked ? `Can't attach: ${it.blocked}.` : 'Tick at least one paragraph first.'); return; }
      const key = it.key, next = items[idx + 1]?.key;
      edit(() => attach(read().find(x => x.key === key) || it), next);
    });
    leaveB.addEventListener('click', () => {
      editor.left.add(it.key);
      const next = items[idx + 1]?.key;
      draw();
      say(`${name(it)}: left as text.`);
      if (items.length) focusItem(next); else { finish(); editor.announce('Captions checked.'); }
    });
    return box;
    function redraw() { const fresh = card(it, idx, n); box.replaceWith(fresh); fresh.querySelector('input[type=radio]:checked')?.focus(); }
  }

  allB.addEventListener('click', () => {
    const count = items.filter(x => !x.blocked).length;
    // One step for them all: each attached in turn on the text so far, then the whole stretch replaced at once.
    let text = editor.getText();
    const before = text;
    for (const it0 of items) {
      if (it0.blocked) continue;
      const it = proposeCaptions(text, { seed: editor.seed, figure, left: editor.left }).find(x => x.key === it0.key);
      if (!it) continue;
      const c = choiceOf(it0), same = c.include.length === it.paras.length;
      try { text = attachCaption(text, it, same ? c : { ...c, include: undefined }, figure).text; } catch { /* left for the person */ }
    }
    let a = 0; while (a < before.length && before[a] === text[a]) a++;
    let b = 0; while (b < before.length - a && b < text.length - a && before[before.length - 1 - b] === text[text.length - 1 - b]) b++;
    edit(() => { if (text !== before) { editor.replace(a, before.length - b, text.slice(a, text.length - b), { block: items.some(x => x.kind === 'figure') ? 'figure' : 'table' }); attached++; undoB.hidden = false; } });
    editor.announce(`${count} caption${count === 1 ? '' : 's'} attached. Undo takes ${count === 1 ? 'it' : 'them'} back.`);
  });

  undoB.addEventListener('click', () => {
    edit(() => { editor.undo(); attached = Math.max(0, attached - 1); undoB.hidden = !attached; });
    say('Undone: the caption is text again.');
  });

  draw();
  if (!items.length) { editor.announce('No captions left to check.'); return null; }
  root.append(dlg); dlg.showModal(); focusItem();
  return dlg;
}
