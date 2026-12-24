// draft.inator: File → Document settings…, the dialog. Each setting (document.js) as a labelled control in its group's
// fieldset, saying where its value comes from (built-in, the site, the collection, or this article), with a way back
// to the inherited value. The preview follows each change as it's made; Cancel (or Escape) puts it back; Save writes
// only what changed. A real form: labels, fieldset names, keyboard order, and a polite live example of how things now
// read. No inline handlers, no inline styles: the host's Content Security Policy is strict.
import { SETTINGS, GROUPS, LAYER_NAMES, describeDocument, getPath, withSetting, documentChanges, documentNames, captionSeparator, validValue } from './document.js';

let uid = 0;
// A value as a writer reads it: a choice by its name ("By section"), a word in quotes, nothing as "(nothing)".
const show = (v, s) => {
  const c = s?.type === 'choice' && s.choices.find(x => x.value === v);
  if (c) return c.label.split(':')[0];
  return v === '' ? '(nothing)' : typeof v === 'string' ? `“${v}”` : String(v);
};

/**
 * Open the dialog.
 * @param {object} bridge  What the editor gives it:
 * @param {Function} bridge.el  The editor's element maker.
 * @param {HTMLElement} bridge.root  Where the dialog goes.
 * @param {() => { layers: object, article: { readable: boolean, kept: string[] } }} bridge.state  The layers now.
 * @param {'article'|'host'} bridge.target  The layer the writer's settings go in (the front matter, or the host's).
 * @param {string} bridge.where  One sentence on where the dialog's button keeps them.
 * @param {string} [bridge.applyLabel='Save']  The button's words ("Save" when the editor stores them itself; "Apply",
 *   or the host's own, when they go to the host, which stores them with its own Save).
 * @param {(value: object|undefined) => void} bridge.preview  Draw the preview with this as the target layer.
 * @param {(value: object|undefined) => void} bridge.save  Keep it (throws with a message the writer can act on).
 * @param {() => void} bridge.cancel  Put the preview back.
 * @param {(message: string) => void} bridge.announce
 * @param {object} [bridge.refNames]  The host's refNames, which win over the words.
 */
export function openDocumentSettings(bridge) {
  const { el } = bridge;
  const opener = document.activeElement;
  const start = bridge.state();
  const target = bridge.target;
  const original = start.layers[target];
  let draft = original === undefined ? undefined : structuredClone(original);
  const readable = start.article.readable;
  const id = 'di-doc-' + (++uid);

  const inherited = layers => describeDocument({ ...layers, [target]: undefined });
  const resolved = () => describeDocument({ ...start.layers, [target]: draft });

  const title = el('h2', { id: id + '-t', text: 'Document settings' });
  const intro = el('p', { class: 'di-hint', text: 'How this text is numbered and worded. References renumber themselves: the text keeps its labels, never numbers. ' + bridge.where });
  const example = el('p', { class: 'di-doc-example', role: 'status', 'aria-live': 'polite', id: id + '-ex' });
  const error = el('p', { class: 'di-error', role: 'alert' });
  const cancel = el('button', { type: 'button', class: 'di-quiet', text: 'Cancel' });
  const applyLabel = String(bridge.applyLabel || 'Save').trim() || 'Save';
  const saves = applyLabel === 'Save';
  const save = el('button', { type: 'submit', class: 'di-primary', text: applyLabel });
  const form = el('form', { method: 'dialog', class: 'di-doc-form', 'aria-describedby': id + '-intro' });
  intro.id = id + '-intro';
  const dialog = el('dialog', { class: 'di-dialog di-doc-dialog', 'aria-labelledby': title.id }, [form]);

  const parts = [title, intro];
  if (!readable) parts.push(el('p', { class: 'di-doc-warn', role: 'note', text: 'This page’s document: key is written in a form the editor keeps as is (on one line, or as a single value), so these settings come from the site, and they can’t be changed here. Change them in the file itself.' }));

  const rows = new Map();
  for (const g of GROUPS) {
    const fs = el('fieldset', { class: 'di-doc-group' }, [el('legend', { text: g.label })]);
    for (const s of SETTINGS.filter(x => x.group === g.id)) {
      const rid = `${id}-${s.path.replace(/\W/g, '-')}`;
      const fromId = rid + '-from', hintId = rid + '-hint';
      const from = el('span', { class: 'di-doc-from', id: fromId });
      const reset = el('button', { type: 'button', class: 'di-link-button di-doc-reset' });
      const note = el('p', { class: 'di-doc-note', hidden: true });
      const hint = s.hint ? el('p', { class: 'di-hint', id: hintId, text: s.hint }) : null;
      const describedBy = [fromId, hint && hintId].filter(Boolean).join(' ');
      let control, read, write;
      if (s.type === 'choice' && s.choices.length <= 2) {
        // A pair of choices: radios, in a fieldset of their own so a screen reader names the question.
        const radios = s.choices.map((c, i) => {
          const r = el('input', { type: 'radio', name: rid, id: `${rid}-${i}`, value: String(c.value), disabled: !readable });
          r.addEventListener('change', () => changed(s, c.value));
          return { r, c, label: el('label', { for: `${rid}-${i}`, class: 'di-doc-radio' }, [r, document.createTextNode(' ' + c.label)]) };
        });
        control = el('fieldset', { class: 'di-doc-choice', 'aria-describedby': describedBy }, [el('legend', { text: s.label }), ...radios.map(x => x.label)]);
        read = () => radios.find(x => x.r.checked)?.c.value;
        write = v => radios.forEach(x => { x.r.checked = x.c.value === v; });
        fs.append(el('div', { class: 'di-doc-row', 'data-path': s.path }, [control, el('div', { class: 'di-doc-meta' }, [from, reset]), hint, note].filter(Boolean)));
      } else if (s.type === 'choice') {
        control = el('select', { id: rid, 'aria-describedby': describedBy, disabled: !readable }, s.choices.map(c => el('option', { value: String(c.value), text: c.label })));
        control.addEventListener('change', () => changed(s, s.choices[control.selectedIndex].value));
        read = () => s.choices[control.selectedIndex]?.value;
        write = v => { const i = s.choices.findIndex(c => c.value === v); if (i >= 0) control.selectedIndex = i; };
        fs.append(el('div', { class: 'di-doc-row', 'data-path': s.path }, [el('label', { for: rid, text: s.label }), control, el('div', { class: 'di-doc-meta' }, [from, reset]), hint, note].filter(Boolean)));
      } else {
        const listId = rid + '-list';
        const list = el('datalist', { id: listId }, (s.suggestions || []).filter(Boolean).map(w => el('option', { value: w })));
        control = el('input', { type: 'text', id: rid, class: 'di-short', list: listId, maxlength: String(s.max), autocomplete: 'off', spellcheck: 'false', 'aria-describedby': describedBy, disabled: !readable });
        control.addEventListener('input', () => {
          const v = control.value;
          if (!validValue(s, v)) { note.textContent = s.empty ? 'Too long, or not one line.' : 'Needs a word: it can’t be empty.'; note.hidden = false; control.setAttribute('aria-invalid', 'true'); return; }
          control.removeAttribute('aria-invalid');
          changed(s, v);
        });
        read = () => control.value;
        write = v => { if (control.value !== v) control.value = v; };
        fs.append(el('div', { class: 'di-doc-row', 'data-path': s.path }, [el('label', { for: rid, text: s.label }), control, list, el('div', { class: 'di-doc-meta' }, [from, reset]), hint, note].filter(Boolean)));
      }
      reset.addEventListener('click', () => {
        draft = withSetting(draft, s.path, undefined);
        if (draft && !Object.keys(draft).length) draft = original === undefined ? undefined : {};
        sync();
        const r = resolved();
        bridge.announce(`${s.label}: back to the ${layerName(r.from[s.path])} setting, ${show(getPath(r.settings, s.path), s)}.`);
        (rows.get(s.path).focusable() || save).focus();
      });
      rows.set(s.path, { s, from, reset, note, write, read, control, focusable: () => (control.tagName === 'FIELDSET' ? control.querySelector('input:checked') || control.querySelector('input') : control) });
    }
    parts.push(fs);
  }
  const unknown = start.article.kept.concat(describeDocument({ [target]: original }).notes.filter(n => n.layer === target && n.problem === 'unknown').map(n => n.path));
  if (unknown.length) parts.push(el('p', { class: 'di-hint di-doc-kept', text: `Also in this article’s settings, kept as written: ${unknown.join(', ')}.` }));
  parts.push(example, error, el('div', { class: 'di-actions' }, [cancel, save]));
  form.append(...parts);

  function changed(s, v) {
    draft = withSetting(draft, s.path, v);
    sync();
  }

  // Bring every row, the example, Save, and the preview up to date with the draft.
  const layerName = layer => (layer === 'builtIn' ? 'built-in' : LAYER_NAMES[layer].toLowerCase());
  function sync() {
    const r = resolved(), up = inherited(start.layers);
    for (const [path, row] of rows) {
      const mine = getPath(draft, path), v = getPath(r.settings, path), was = getPath(up.settings, path);
      const set = mine !== undefined && validValue(row.s, mine);
      row.write(v);
      if (row.control.getAttribute('aria-invalid') === 'true' && validValue(row.s, row.read())) row.control.removeAttribute('aria-invalid');
      row.from.textContent = set ? 'Set for this article' : `From: ${layerName(r.from[path])}`;
      row.reset.hidden = !set || !readable;
      row.reset.textContent = `Use the ${layerName(up.from[path])} setting (${show(was, row.s)})`;
      row.reset.setAttribute('aria-label', `${row.s.label}: use the ${layerName(up.from[path])} setting, ${show(was, row.s)}`);
      if (mine !== undefined && !validValue(row.s, mine)) {
        row.note.textContent = `This article says ${show(mine, null)}, which this setting doesn’t take: kept as written, and the inherited value used.`;
        row.note.hidden = false;
      } else if (row.control.getAttribute('aria-invalid') !== 'true') row.note.hidden = true;
    }
    const names = { ...documentNames(r.settings), ...(bridge.refNames || {}) }, sep = captionSeparator(r.settings);
    const eqN = r.settings.numbering.equation_style === 'by_section' ? '2.1' : '1';
    example.textContent = `Reads as: equation (${eqN}), “${names.eq(eqN)}” in the text; “${names.fig(1)}${sep}” and “${names.tab(1)}${sep}” before captions.`;
    const dirty = readable && documentChanges(original, draft).paths.length > 0;
    if (dirty) { save.removeAttribute('aria-disabled'); save.removeAttribute('title'); }
    else { save.setAttribute('aria-disabled', 'true'); save.title = readable ? 'Nothing has changed yet' : 'These settings can’t be changed here'; }
    error.textContent = '';
    bridge.preview(draft);
  }

  let closed = false;
  function close(kept) {
    if (closed) return;
    closed = true;
    if (!kept) bridge.cancel();
    dialog.close(); dialog.remove();
    if (opener && opener.isConnected && typeof opener.focus === 'function' && !opener.closest('.di-menu')) opener.focus();
    else bridge.focus?.();
  }
  cancel.addEventListener('click', () => close(false));
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(false); });
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (save.getAttribute('aria-disabled') === 'true') { bridge.announce(save.title + '.'); return; }
    try {
      const { paths } = documentChanges(original, draft);
      bridge.save(draft);
      close(true);
      bridge.announce(`Document settings ${saves ? 'saved' : 'applied'}: ${paths.length} change${paths.length === 1 ? '' : 's'}.`);
    } catch (err) { error.textContent = (saves ? 'Not saved: ' : 'Not applied: ') + (err?.message || err); }
  });

  bridge.root.append(dialog);
  sync();
  dialog.showModal();
  const first = [...rows.values()][0];
  (first && readable ? first.focusable() : cancel).focus();
  return dialog;
}
