// draft.inator: the merge view (docs/merging.md, section 4). Two parts:
//
// - createMergeModel: the pure part, no DOM (test/merge-view.test.js runs it in Node). It holds a merge (merge3), the
//   person's decisions (each one Undo step), the confirmations of audience changes, and the host's own items, and
//   says when Accept may go on: every conflict decided, every host item resolved, and checkAudience passing or each
//   change it lists confirmed. A change inside an `audience` conflict counts as confirmed by its answer only when the
//   view showed who would be able to read each choice before the person answered (cms.inator's condition; Randal
//   agreed). A second round (a newer "theirs", or the writer's own text changed) carries over each decision whose
//   conflict is unchanged, and asks again, with a note, where it changed.
// - createMergeView: the panel, in the preview's place like Versions: each conflict with yours, theirs, and the
//   original side by side, the words that differ marked (<del>, <ins>), the choices, and who will read each one for an
//   `audience` conflict. Keyboard: N and P (or J and K) move between conflicts; 1 to 4 and E choose; ⌘Z and ⇧⌘Z undo
//   and redo a choice. Announcements in a live region. Plain browser JavaScript; no inline handlers.
//
// Nothing is guessed: until a person decides, the writer's own text stays in the text pane untouched, and Accept
// replaces it, as one Undo step, with the text the decisions make.

import { merge3, resolve, compare, checkAudience, AUDIENCE_REASONS, CONFLICT_KINDS } from './merge.js';

/** The words for each choice, by default (a merge of a newer version into the writer's text). */
export const MERGE_WORDS = Object.freeze({
  mine: 'Yours', theirs: 'Theirs', base: 'What it was',
  keepMine: 'Keep yours', takeTheirs: 'Take theirs', keepBoth: 'Keep both', keepBase: 'Keep the original', edit: 'Edit…',
  minePlace: 'Your place', theirPlace: 'Their place', bothPlaces: 'Both places', asItIs: 'Keep as it is'
});

const sigOf = c => JSON.stringify([c.kind, c.base, c.mine, c.theirs, c.problem || '', c.why || '']);
/** A change checkAudience lists, as a key that stays the same while the same words stand in the same place's readers. */
export const changeKey = ch => JSON.stringify([ch.why, ch.text, ch.zones || {}, ch.problem || '']);
const isEdit = choice => !!choice && typeof choice === 'object';

/**
 * The choices a conflict offers, in order: [{ id, label, key }]. `id` is what resolve() takes ('mine', 'theirs',
 * 'both', 'base') or 'edit'. A structure problem (a marker the host can't make sense of) is Keep as it is, or Edit.
 */
export function choicesFor(c, words = MERGE_WORDS) {
  const w = { ...MERGE_WORDS, ...words };
  const same = c.base === c.mine && c.mine === c.theirs;
  if (c.problem || same) return [{ id: 'mine', label: w.asItIs, key: '1' }, { id: 'edit', label: w.edit, key: 'e' }];
  if (c.kind === 'move') return [{ id: 'mine', label: w.minePlace, key: '1' }, { id: 'theirs', label: w.theirPlace, key: '2' }, { id: 'both', label: w.bothPlaces, key: '3' }, { id: 'edit', label: w.edit, key: 'e' }];
  const list = [{ id: 'mine', label: w.keepMine, key: '1' }, { id: 'theirs', label: w.takeTheirs, key: '2' }];
  if (c.kind !== 'delete-edit') list.push({ id: 'both', label: w.keepBoth, key: '3' });
  list.push({ id: 'base', label: w.keepBase, key: '4' }, { id: 'edit', label: w.edit, key: 'e' });
  return list;
}

/**
 * A person's own wording for a conflict, with the spacing round the conflict's words kept: a sentence's conflict
 * carries the space after it, which a person writing anew in a box shouldn't have to remember.
 */
export function withSpacing(c, text) {
  const ref = [c.mine, c.theirs, c.base].find(x => x && x.trim()) || '';
  const lead = /^\s*/.exec(ref)[0], trail = /\s*$/.exec(ref)[0];
  const core = String(text ?? '').trim();
  return core ? lead + core + trail : '';
}
const coreOf = s => String(s ?? '').trim();

/** What a choice did, in words for announcements ("took theirs"). */
export function choiceDone(choice, words = MERGE_WORDS) {
  const w = { ...MERGE_WORDS, ...words };
  if (isEdit(choice)) return 'your own wording';
  return { mine: w.keepMine, theirs: w.takeTheirs, both: w.keepBoth, base: w.keepBase }[choice]?.replace(/^\S+/, s => ({ Keep: 'kept', Take: 'took' }[s] || s.toLowerCase())) || String(choice);
}

/**
 * The host's zone names in a stretch of a text, in order (null: everyone), from the host's `zones(text)` entries:
 * marker lines and spaces don't count. `problem` is true when the host reports marker structure it can't make sense
 * of in the text.
 */
export function zoneNamesIn(entries, text, start, end) {
  const n = Math.max(0, end - start), at = new Array(n).fill(null), mark = new Uint8Array(n);
  let problem = false;
  for (const z of Array.isArray(entries) ? entries : []) {
    if (z?.problem) { problem = true; continue; }
    const a = Math.max(start, z?.start | 0), b = Math.min(end, z?.end | 0);
    for (let i = a; i < b; i++) {
      if (z.marker) mark[i - start] = 1;
      else if (z.zone != null && z.zone !== '' && !mark[i - start]) at[i - start] = String(z.zone);
    }
  }
  const names = [];
  for (let i = 0; i < n; i++) {
    if (mark[i] || /\s/.test(text[start + i])) continue;
    if (!names.includes(at[i])) names.push(at[i]);
  }
  return { names, problem };
}

/** Who reads a list of zone names, in words: "everyone", "only “members”", or a mix. */
export function readersText(names, label = null) {
  if (names == null) return 'not in this text';
  if (!names.length) return 'nobody: no words are left here';
  // "No zone" is the text's own readers: the host may name them (zoneLabel(null)), say, "members" in an entry only
  // members can read; "everyone" only when it doesn't.
  const one = n => (n === null ? ((typeof label === 'function' && label(null)) || 'everyone') : n === false ? 'a marker line' : (typeof label === 'function' && label(n)) || `only “${n}”`);
  if (names.length === 1) return one(names[0]);
  return 'partly ' + names.map(one).join(', partly ');
}

/**
 * The merge view's state, apart from the page.
 *
 * @param {object} p
 * @param {string} p.base  @param {string} p.mine  @param {string} p.theirs
 * @param {Function} [p.zones]  The host's audience zones (docs/merging.md, section 3a).
 * @param {'sentence'|'word'} [p.within]
 * @param {Array<{ id, title, summary?, choices: Array<{ id, label }>, chosen?, resolved? }>} [p.extraItems]  The host's
 *   own items (its fields), resolved by the host.
 * @param {object} [p.previous]  The model of an earlier round: decisions whose conflict is unchanged are carried over.
 * @param {object} [p.result]  A merge3 or revert result already made (otherwise merge3 is run here).
 */
export function createMergeModel({ base = '', mine = '', theirs = '', zones = null, within, extraItems = [], previous = null, result = null } = {}) {
  base = String(base); mine = String(mine); theirs = String(theirs);
  const zonesFn = typeof zones === 'function' ? zones : null;
  const r = result || merge3(base, mine, theirs, { ...(zonesFn && { zones: zonesFn }), ...(within && { within }) });
  const decisions = new Map(), notes = new Map(), confirmed = new Set();
  if (previous) {
    const old = previous.exportDecisions();
    for (const c of r.conflicts) {
      const hit = old.find(d => d.sig === sigOf(c));
      if (hit) { decisions.set(c.id, { choice: hit.choice, shown: hit.shown, carried: true }); continue; }
      // The same place, changed on one side since it was decided: asked again, and said why.
      const near = old.find(d => d.kind === c.kind && d.base === c.base && (d.mine === c.mine) !== (d.theirs === c.theirs));
      if (near) notes.set(c.id, near.mine === c.mine ? 'theirs-changed' : 'mine-changed');
    }
    for (const k of previous.confirmedKeys()) confirmed.add(k);
  }
  const extras = (Array.isArray(extraItems) ? extraItems : []).filter(x => x && x.id != null).map(x => ({ ...x, id: String(x.id), choices: [...(x.choices || [])], resolved: !!x.resolved }));
  // Carried over from an earlier round: the host's own answers stand unless it gives new items.
  if (previous && !extras.length) for (const x of previous.extras()) extras.push({ ...x });
  const undoStack = [], redoStack = [];
  const snap = () => ({ d: new Map(decisions), c: new Set(confirmed) });
  const put = s => { decisions.clear(); for (const [k, v] of s.d) decisions.set(k, v); confirmed.clear(); for (const k of s.c) confirmed.add(k); };
  const step = fn => { undoStack.push(snap()); redoStack.length = 0; fn(); };
  const choices = (extra = {}) => ({ ...Object.fromEntries([...decisions].map(([id, d]) => [id, d.choice])), ...extra });
  let cache = null, audCache = null;
  function resolved() {
    const key = JSON.stringify(choices());
    if (cache?.key !== key) cache = { key, value: resolve(r, choices()) };
    return cache.value;
  }
  function audience(text) {
    if (!zonesFn) return { ok: true, changes: [], unclear: [], problems: {}, simplified: false };
    if (audCache?.text !== text) audCache = { text, value: checkAudience(base, mine, theirs, text, { zones: zonesFn }) };
    return audCache.value;
  }
  const byId = id => r.conflicts.find(c => c.id === id);

  const model = {
    base, mine, theirs, result: r, zones: zonesFn,
    get conflicts() { return r.conflicts; },
    get clean() { return r.clean; },
    decision: id => decisions.get(id) || null,
    note: id => notes.get(id) || null,
    /** Decide a conflict: 'mine', 'theirs', 'both', 'base', or { text }. `shown`: its readers were shown first. One Undo step. */
    decide(id, choice, { shown = false } = {}) {
      const c = byId(id);
      if (!c) throw new RangeError(`No conflict ${id}.`);
      if (!isEdit(choice) && !['mine', 'theirs', 'both', 'base'].includes(choice)) throw new TypeError(`decide(): 'mine', 'theirs', 'both', 'base', or { text }, not ${JSON.stringify(choice)}.`);
      step(() => { decisions.set(id, { choice: isEdit(choice) ? { text: String(choice.text ?? '') } : choice, shown: !!shown }); notes.delete(id); });
    },
    /** Ask again: the conflict is undecided (one Undo step). */
    reopen(id) { if (decisions.has(id)) step(() => decisions.delete(id)); },
    /** Confirm a change checkAudience lists (one Undo step). */
    confirm(change) { const k = changeKey(change); if (!confirmed.has(k)) step(() => confirmed.add(k)); },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },
    undo() { if (!undoStack.length) return false; redoStack.push(snap()); put(undoStack.pop()); return true; },
    redo() { if (!redoStack.length) return false; undoStack.push(snap()); put(redoStack.pop()); return true; },
    /** The text the decisions make (the writer's own words at every conflict still undecided). */
    text: () => resolved().text,
    resolved,
    /** checkAudience on the text as decided. */
    audience: () => audience(resolved().text),
    /**
     * Who would be able to read a conflict's words with this choice, in the text the other decisions make: the host's
     * zone names where the answer would stand (null: everyone; [] when the choice leaves no words there). null without
     * zones.
     */
    readersOf(id, choice) {
      if (!zonesFn) return null;
      const rr = resolve(r, choices({ [id]: choice }));
      const spots = (rr.settled || []).filter(s => s.id === id && s.end > s.start);
      let entries;
      try { entries = zonesFn(rr.text); } catch { return { names: [], problem: true }; }
      const names = [];
      let problem = false;
      for (const s of spots) {
        const z = zoneNamesIn(entries, rr.text, s.start, s.end);
        problem ||= z.problem;
        for (const n of z.names) if (!names.includes(n)) names.push(n);
      }
      return { names, problem };
    },
    /** The changes checkAudience lists that no answer or confirmation covers yet. */
    unconfirmed() {
      const res = resolved(), aud = audience(res.text);
      const shown = new Set([...decisions].filter(([id, d]) => d.shown && byId(id)?.kind === 'audience').map(([id]) => id));
      const inAnswer = ch => (res.settled || []).some(s => shown.has(s.id) && s.end > s.start && ch.start >= s.start && ch.end <= s.end);
      return aud.changes.filter(ch => !confirmed.has(changeKey(ch)) && !inAnswer(ch));
    },
    isConfirmed: change => confirmed.has(changeKey(change)),
    /** What still holds Accept back. */
    gate() {
      const undecided = r.conflicts.filter(c => !decisions.has(c.id)).map(c => c.id);
      const pendingExtras = extras.filter(x => !x.resolved).map(x => x.id);
      const unconfirmed = model.unconfirmed();
      return { ok: !undecided.length && !pendingExtras.length && !unconfirmed.length, undecided, extras: pendingExtras, unconfirmed };
    },
    /** What merged on its own: the writer's text compared with the merged text as held (blocks that differ). */
    merged() { return compare(mine, r.text).blocks.filter(b => b.type !== 'same' && b.type !== 'moved-from'); },
    // The host's own items.
    extras: () => extras.map(x => ({ ...x })),
    updateExtra(id, patch = {}) {
      const x = extras.find(e => e.id === String(id));
      if (!x) return false;
      for (const k of ['chosen', 'resolved', 'summary', 'title']) if (k in patch) x[k] = k === 'resolved' ? !!patch[k] : patch[k];
      return true;
    },
    // For the next round.
    exportDecisions: () => [...decisions].map(([id, d]) => { const c = byId(id); return { sig: sigOf(c), kind: c.kind, base: c.base, mine: c.mine, theirs: c.theirs, choice: d.choice, shown: d.shown }; }),
    confirmedKeys: () => [...confirmed]
  };
  return model;
}

// ---------- The panel ----------

function el(tag, attrs = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') n.textContent = v;
    else if (k === 'class') n.className = v;
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  for (const kid of [].concat(kids)) if (kid != null && kid !== false) n.append(kid);
  return n;
}
let uid = 0;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const clip = (s, n = 140) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** Text with the words that differ from `from` marked: <del> what went, <ins> what came; markers stay whole. */
export function markedDiff(from, to) {
  const frag = document.createDocumentFragment();
  if (!to && from) { frag.append(el('span', { class: 'di-m-empty', text: '(taken out)' })); return frag; }
  if (!to) { frag.append(el('span', { class: 'di-m-empty', text: '(nothing here)' })); return frag; }
  const r = compare(from, to);
  const add = (b, text) => frag.append(document.createTextNode(text));
  r.blocks.forEach((b, i) => {
    if (i) frag.append(document.createTextNode('\n\n'));
    if (b.type === 'same') add(b, to.slice(b.b[0], b.b[1]));
    else if (b.type === 'changed' || (b.type === 'moved' && b.parts)) for (const p of b.parts) frag.append(p.type === 'same' ? document.createTextNode(p.text) : el(p.type, { text: p.text }));
    else if (b.type === 'ins') frag.append(el('ins', { text: b.text }));
    else if (b.type === 'del') frag.append(el('del', { text: b.text }));
    else if (b.type === 'moved') frag.append(el('span', { class: 'di-m-moved', text: b.text }));
    else if (b.type === 'moved-from') frag.append(el('del', { class: 'di-m-moved', text: b.text }));
  });
  return frag;
}

/**
 * @param {object} p
 * @param {object} p.model  createMergeModel's result (setModel replaces it for a second round).
 * @param {string} p.title  The panel's heading ("Merge: your text and the version saved at 14:10 by Ana").
 * @param {string} [p.intro]  What happened, in a sentence.
 * @param {object} [p.words]  MERGE_WORDS, changed (a revert says "the current text", not "yours").
 * @param {(name: string) => string} [p.zoneLabel]  A zone's readers in words ("members only").
 * @param {(text: string, model: object) => void|Promise<void>} p.onAccept
 * @param {() => void} p.onLeave
 * @param {(id: string, choiceId: string) => any} [p.onExtraItem]  The host's item answered; may return { chosen, resolved, summary }.
 * @param {string} [p.acceptLabel]
 */
export function createMergeView({ model, title, intro = '', words = {}, zoneLabel = null, onAccept, onLeave, onExtraItem = null, acceptLabel = 'Accept the merge' }) {
  const W = { ...MERGE_WORDS, ...words };
  const id = 'di-m-' + ++uid;
  const heading = el('h2', { id: id + '-h', tabindex: '-1', text: title });
  const leave = el('button', { type: 'button', class: 'di-quiet', text: 'Leave the merge' });
  const introP = el('p', { class: 'di-m-intro', text: intro });
  const live = el('p', { class: 'di-sr', role: 'status', 'aria-live': 'polite' });
  const summary = el('p', { class: 'di-m-summary' });
  const prev = el('button', { type: 'button', class: 'di-quiet', text: 'Previous conflict', 'aria-keyshortcuts': 'P' });
  const next = el('button', { type: 'button', class: 'di-quiet', text: 'Next conflict', 'aria-keyshortcuts': 'N' });
  const undoB = el('button', { type: 'button', class: 'di-quiet', text: 'Undo', 'aria-keyshortcuts': 'Control+Z Meta+Z' });
  const redoB = el('button', { type: 'button', class: 'di-quiet', text: 'Redo', 'aria-keyshortcuts': 'Control+Shift+Z Meta+Shift+Z' });
  const keysNote = el('p', { class: 'di-m-keys', text: 'Keys: N or P for the next or previous conflict; 1 to 4 to choose, E to edit; ⌘Z (Ctrl+Z) to undo a choice.' });
  const tools = el('div', { class: 'di-m-tools' }, [prev, next, undoB, redoB]);
  const review = el('details', { class: 'di-m-review' });
  const list = el('div', { class: 'di-m-list' });
  const extrasBox = el('div', { class: 'di-m-extras' });
  const audienceBox = el('div', { class: 'di-m-audience' });
  const accept = el('button', { type: 'button', class: 'di-primary', text: acceptLabel, 'aria-describedby': id + '-why' });
  const why = el('p', { id: id + '-why', class: 'di-m-why' });
  const foot = el('div', { class: 'di-m-foot' }, [accept, why]);
  const element = el('section', { class: 'di-pane di-merge', 'aria-labelledby': id + '-h', hidden: true }, [
    el('div', { class: 'di-v-head' }, [heading, leave]), introP, live, summary, tools, keysNote, review, list, extrasBox, audienceBox, foot
  ]);

  let m = model, open = false, current = 0, editing = null, busy = false;
  const say = msg => { live.textContent = ''; setTimeout(() => { live.textContent = msg; }, 30); };
  const conflictWords = c => (c.problem ? 'Marker structure is broken here' : c.why ? AUDIENCE_REASONS[c.why] || CONFLICT_KINDS.audience : CONFLICT_KINDS[c.kind] || c.kind);
  const noteWords = n => (n === 'theirs-changed' ? `${W.theirs === 'Theirs' ? 'They' : W.theirs} changed this again since you decided: asked again.` : n === 'mine-changed' ? 'Your text changed here since you decided: asked again.' : '');

  function readersLine(c, choice) {
    const r = m.readersOf(c.id, choice);
    if (!r) return null;
    return readersText(r.names, zoneLabel) + (r.problem ? ' (a marker problem makes this unclear)' : '');
  }

  function drawConflict(c, n, total) {
    const d = m.decision(c.id), note = m.note(c.id);
    const h = el('h3', { id: `${id}-${c.id}-h`, tabindex: '-1', text: `Conflict ${n} of ${total}: ${conflictWords(c)}` });
    const state = el('p', { class: 'di-m-state' + (d ? ' di-m-done' : ''), text: d ? `Decided: ${choiceDone(d.choice, W)}${d.carried ? ' (carried over from before)' : ''}.` : 'Not decided yet: your words stay until you choose.' });
    const col = (label, from, to, cls) => el('div', { class: 'di-m-col ' + cls }, [el('h4', { text: label }), el('div', { class: 'di-m-text' }, [from === null ? document.createTextNode(to || '') : markedDiff(from, to)])]);
    const cols = el('div', { class: 'di-m-cols' }, [
      col(W.mine, c.base, c.mine, 'di-m-mine'), col(W.theirs, c.base, c.theirs, 'di-m-theirs'),
      col(W.base, null, c.base || '', 'di-m-base')
    ]);
    if (!c.base) cols.lastChild.querySelector('.di-m-text').append(el('span', { class: 'di-m-empty', text: '(nothing here)' }));
    const kids = [h, state];
    if (note) kids.push(el('p', { class: 'di-m-note', text: noteWords(note) }));
    if (c.unclear?.length) kids.push(el('p', { class: 'di-m-note', text: `A marker problem in ${c.unclear.join(', ')} makes who reads this unclear: only the site can settle it, so you decide.` }));
    kids.push(cols);
    const opts = choicesFor(c, W);
    // Who will read each choice, shown before the buttons (cms.inator's condition: an answer confirms an audience
    // change only when this was shown first).
    let shown = false;
    if (c.kind === 'audience' && m.zones) {
      const written = c.zones && ['mine', 'theirs', 'base'].filter(k => c.zones[k]).map(k => `${k === 'mine' ? W.mine.toLowerCase() : k === 'theirs' ? W.theirs.toLowerCase() : W.base.toLowerCase()}: ${readersText(c.zones[k], zoneLabel)}`);
      if (written?.length) kids.push(el('p', { class: 'di-m-written', text: 'Written for · ' + written.join(' · ') }));
      const ul = el('ul', { class: 'di-m-readers', 'aria-label': 'Who will be able to read it, for each choice' });
      for (const o of opts.filter(o => o.id !== 'edit')) ul.append(el('li', {}, [el('strong', { text: o.label + ': ' }), document.createTextNode(readersLine(c, o.id))]));
      kids.push(el('p', { class: 'di-m-readers-h', text: 'Who will be able to read it:' }), ul);
      shown = true;
    }
    const group = el('div', { class: 'di-m-choices', role: 'group', 'aria-label': `Choose for conflict ${n}` });
    for (const o of opts) {
      const pressed = o.id === 'edit' ? isEdit(d?.choice) : d && d.choice === o.id;
      group.append(el('button', { type: 'button', class: pressed ? 'di-primary' : 'di-quiet', 'data-conflict': c.id, 'data-choice': o.id, 'data-focus': `${c.id}:${o.id}`, 'aria-pressed': String(!!pressed), 'aria-keyshortcuts': o.key.toUpperCase(), text: o.label }));
    }
    if (d) group.append(el('button', { type: 'button', class: 'di-link-button', 'data-conflict': c.id, 'data-choice': 'reopen', 'data-focus': `${c.id}:reopen`, text: 'Ask again' }));
    kids.push(group);
    if (editing === c.id) {
      const ta = el('textarea', { class: 'di-m-edit', id: `${id}-${c.id}-ta`, rows: '5', 'data-focus': `${c.id}:ta` });
      ta.value = coreOf(isEdit(d?.choice) ? d.choice.text : (c.mine || c.theirs || c.base));
      const readers = c.kind === 'audience' && m.zones ? el('p', { class: 'di-m-edit-readers', 'aria-live': 'polite' }) : null;
      const update = () => { if (readers) readers.textContent = 'Who will be able to read it: ' + readersLine(c, { text: withSpacing(c, ta.value) }); };
      ta.addEventListener('input', update); update();
      const apply = el('button', { type: 'button', class: 'di-primary', 'data-focus': `${c.id}:apply`, text: 'Use these words' });
      const cancel = el('button', { type: 'button', class: 'di-quiet', text: 'Cancel' });
      apply.addEventListener('click', () => { editing = null; choose(c, { text: withSpacing(c, ta.value) }, !!readers); });
      cancel.addEventListener('click', () => { editing = null; draw(`${c.id}:edit`); });
      ta.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); editing = null; draw(`${c.id}:edit`); } });
      kids.push(el('div', { class: 'di-m-editbox' }, [el('label', { for: ta.id, text: 'Your own wording for this place' }), ta, readers, el('div', { class: 'di-v-actions' }, [apply, cancel])]));
    }
    const sec = el('section', { class: 'di-m-conflict' + (d ? ' di-m-decided' : ''), 'aria-labelledby': h.id, 'data-id': c.id }, kids);
    sec.dataset.shown = shown ? '1' : '';
    return sec;
  }

  function drawExtras() {
    extrasBox.replaceChildren();
    const items = m.extras();
    if (!items.length) return;
    extrasBox.append(el('h3', { text: 'From the site' }));
    items.forEach((x, k) => {
      const h = el('h4', { id: `${id}-x${k}`, text: x.title || x.id });
      const group = el('div', { class: 'di-m-choices', role: 'group', 'aria-label': `Choose for ${x.title || x.id}` });
      for (const ch of x.choices) group.append(el('button', { type: 'button', class: x.chosen === ch.id ? 'di-primary' : 'di-quiet', 'data-extra': x.id, 'data-choice': ch.id, 'data-focus': `x:${x.id}:${ch.id}`, 'aria-pressed': String(x.chosen === ch.id), text: ch.label }));
      extrasBox.append(el('section', { class: 'di-m-conflict di-m-extra' + (x.resolved ? ' di-m-decided' : ''), 'aria-labelledby': h.id }, [
        h, x.summary && el('p', { text: x.summary }), el('p', { class: 'di-m-state' + (x.resolved ? ' di-m-done' : ''), text: x.resolved ? 'Resolved.' : 'Needs you.' }), group
      ]));
    });
  }

  function zonesWords(z = {}) {
    const parts = [];
    if ('text' in z) parts.push(`here: ${readersText([z.text], zoneLabel)}`);
    if ('mine' in z) parts.push(`${W.mine.toLowerCase()}: ${readersText([z.mine], zoneLabel)}`);
    if ('theirs' in z) parts.push(`${W.theirs.toLowerCase()}: ${readersText([z.theirs], zoneLabel)}`);
    if ('base' in z) parts.push(`${W.base.toLowerCase()}: ${readersText([z.base], zoneLabel)}`);
    return parts.join(' · ');
  }

  function drawAudience() {
    audienceBox.replaceChildren();
    if (!m.zones) return;
    const aud = m.audience(), open = new Set(m.unconfirmed().map(changeKey));
    if (!aud.changes.length) return;
    audienceBox.append(el('h3', { text: 'Who can read what' }),
      el('p', { class: 'di-m-intro', text: 'The text as decided puts these words in front of other readers than the ones they were written for. Keep each (you confirm it), or change it.' }));
    const ul = el('ul', { class: 'di-m-changes' });
    aud.changes.forEach((ch, k) => {
      const key = changeKey(ch), pending = open.has(key);
      const li = el('li', { class: pending ? '' : 'di-m-decided' }, [
        el('strong', { text: AUDIENCE_REASONS[ch.why] || ch.why }), document.createTextNode(': '), el('q', { text: clip(ch.text) }),
        el('span', { class: 'di-m-zones', text: ' ' + zonesWords(ch.zones) })
      ]);
      if (pending) li.append(el('span', { class: 'di-v-actions' }, [
        el('button', { type: 'button', class: 'di-quiet', 'data-confirm': String(k), 'data-focus': `a:${k}:keep`, text: 'Keep' }),
        el('button', { type: 'button', class: 'di-quiet', 'data-change': String(k), 'data-focus': `a:${k}:change`, text: 'Change' })
      ]));
      else li.append(el('span', { class: 'di-m-state di-m-done', text: m.isConfirmed(ch) ? ' Confirmed.' : ' Confirmed by your answer, with its readers shown.' }));
      ul.append(li);
    });
    audienceBox.append(ul);
  }

  function draw(focusKey) {
    const had = element.contains(document.activeElement);
    const active = focusKey ?? (had ? document.activeElement.closest?.('[data-focus]')?.dataset.focus : null);
    const total = m.conflicts.length, g = m.gate();
    const mergedBlocks = m.merged();
    const decided = total - g.undecided.length;
    summary.textContent = `${plural(mergedBlocks.length, 'change')} merged, ` + (total ? `${total} need${total === 1 ? 's' : ''} you (${decided} decided)` : 'none need you') +
      (m.result.spacing ? `. Where both of you re-broke a paragraph’s lines differently, your line breaks are kept (${m.result.spacing}).` : '.') +
      (m.result.simplified ? ' Some paragraphs were too long to compare word by word, so they are shown whole.' : '');
    // What merged on its own, so nothing merged is hidden: collapsed under Review.
    review.replaceChildren(el('summary', { text: mergedBlocks.length ? `Review what merged (${mergedBlocks.length})` : 'Nothing else changed' }));
    const box = el('div', { class: 'di-v-diff' });
    for (const b of mergedBlocks) {
      const p = el('div', { class: 'di-v-para' });
      if (b.type === 'changed' || (b.type === 'moved' && b.parts)) { const q = el('p'); for (const part of b.parts) q.append(part.type === 'same' ? document.createTextNode(part.text) : el(part.type, { text: part.text })); p.append(q); }
      else if (b.type === 'ins') p.append(el('span', { class: 'di-v-flag', text: 'A paragraph added' }), el('ins', { text: b.text }));
      else if (b.type === 'del') p.append(el('span', { class: 'di-v-flag', text: 'A paragraph taken out' }), el('del', { text: b.text }));
      else if (b.type === 'moved') p.append(el('span', { class: 'di-v-flag', text: 'A paragraph moved here' }), el('p', { text: b.text }));
      box.append(p);
    }
    review.append(box);
    prev.hidden = next.hidden = total < 2;
    keysNote.hidden = !total;
    undoB.disabled = !m.canUndo; redoB.disabled = !m.canRedo;
    list.replaceChildren(...m.conflicts.map((c, n) => drawConflict(c, n + 1, total)));
    drawExtras();
    drawAudience();
    const reasons = [];
    if (g.undecided.length) reasons.push(`${plural(g.undecided.length, 'conflict')} to decide`);
    if (g.extras.length) reasons.push(`${plural(g.extras.length, 'item')} from the site to resolve`);
    if (g.unconfirmed.length) reasons.push(`${plural(g.unconfirmed.length, 'change')} of who can read what to confirm`);
    accept.disabled = !g.ok || busy;
    why.textContent = g.ok ? (total || m.extras().length ? 'Everything is decided.' : 'Accepting puts these changes into your text, as one step Undo takes back.') : 'Not yet: ' + reasons.join(', ') + '.';
    // The panel is drawn afresh: the focus goes back to the same control, or to the heading.
    if (open && (active || had)) {
      const t = active && element.querySelector(`[data-focus="${CSS.escape(active)}"]`);
      if (t) t.focus();
      else if (!element.contains(document.activeElement)) heading.focus();
    }
  }

  function choose(c, choice, shownNow) {
    const sec = list.querySelector(`[data-id="${c.id}"]`);
    const shown = shownNow ?? sec?.dataset.shown === '1';
    m.decide(c.id, choice, { shown });
    const left = m.gate().undecided.length;
    current = Math.max(0, m.conflicts.findIndex(x => x.id === c.id));
    draw(`${c.id}:${isEdit(choice) ? 'edit' : choice}`);
    const n = m.conflicts.indexOf(c) + 1;
    const g = m.gate();
    say(`Conflict ${n} settled: ${choiceDone(choice, W)}. ` + (left ? `${left} left.` : g.ok ? 'Every conflict is decided: Accept is ready.' : 'Every conflict is decided. ' + why.textContent));
  }

  function moveTo(k) {
    const total = m.conflicts.length;
    if (!total) { say('No conflicts: everything merged on its own.'); return; }
    current = (k + total) % total;
    const c = m.conflicts[current], d = m.decision(c.id);
    const h = element.querySelector(`#${CSS.escape(`${id}-${c.id}-h`)}`);
    h?.focus(); h?.scrollIntoView?.({ block: 'start' });
    say(`Conflict ${current + 1} of ${total}: ${conflictWords(c)}. ${d ? 'Decided: ' + choiceDone(d.choice, W) : 'Not decided'}.`);
  }
  // The conflict the choice keys answer: the one holding the focus, or the current one; none from the site's items
  // or the audience list, so a key there never answers a conflict out of sight.
  const conflictAtFocus = () => {
    const a = document.activeElement;
    if (a?.closest?.('.di-m-extras, .di-m-audience, .di-m-foot')) return null;
    const sec = a?.closest?.('.di-m-conflict[data-id]');
    return sec ? m.conflicts.find(c => c.id === sec.dataset.id) : m.conflicts[current];
  };

  prev.addEventListener('click', () => moveTo(current - 1));
  next.addEventListener('click', () => moveTo(current + 1));
  const doUndo = () => { if (m.undo()) { draw(); say('Undone.'); } else say('Nothing to undo in the merge.'); };
  const doRedo = () => { if (m.redo()) { draw(); say('Redone.'); } else say('Nothing to redo.'); };
  undoB.addEventListener('click', doUndo);
  redoB.addEventListener('click', doRedo);
  leave.addEventListener('click', () => { api.close(); onLeave?.(); });
  element.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !element.contains(b)) return;
    if (b.dataset.conflict) {
      const c = m.conflicts.find(x => x.id === b.dataset.conflict);
      if (!c) return;
      current = m.conflicts.indexOf(c);
      const ch = b.dataset.choice;
      if (ch === 'reopen') { m.reopen(c.id); draw(`${c.id}:mine`); say(`Conflict ${current + 1} is undecided again.`); return; }
      if (ch === 'edit') { editing = c.id; draw(`${c.id}:ta`); return; }
      choose(c, ch);
      return;
    }
    if (b.dataset.extra) {
      const xid = b.dataset.extra, ch = b.dataset.choice;
      m.updateExtra(xid, { chosen: ch });
      let back;
      try { back = onExtraItem?.(xid, ch); } catch (err) { say('The site couldn’t take that answer: ' + (err?.message || err)); }
      Promise.resolve(back).then(patch => { if (patch && typeof patch === 'object') m.updateExtra(xid, patch); draw(`x:${xid}:${ch}`); say(`${m.extras().find(x => x.id === xid)?.title || xid}: ${b.textContent}.`); }, () => draw());
      draw(`x:${xid}:${ch}`);
      return;
    }
    if (b.dataset.confirm != null) {
      const ch = m.audience().changes[Number(b.dataset.confirm)];
      if (ch) { m.confirm(ch); draw(); say('Confirmed: those words keep the readers shown.' + (m.gate().ok ? ' Accept is ready.' : '')); accept.disabled ? heading.focus() : accept.focus(); }
      return;
    }
    if (b.dataset.change != null) {
      const ch = m.audience().changes[Number(b.dataset.change)];
      if (!ch) return;
      // The answer nearest those words is asked again; if none is near, the text is the writer's to change after Accept.
      const res = m.resolved();
      const near = (res.settled || []).map(s => ({ s, d: s.end <= ch.start ? ch.start - s.end : s.start >= ch.end ? s.start - ch.end : 0 })).sort((x, y) => x.d - y.d)[0];
      if (near) { m.reopen(near.s.id); current = m.conflicts.findIndex(c => c.id === near.s.id); draw(`${near.s.id}:mine`); say(`Conflict ${current + 1} is undecided again: choose another answer, or edit it.`); }
      else say('Those words aren’t in any conflict you answered: accept nothing yet, or leave the merge and change your text first.');
    }
  });
  element.addEventListener('keydown', e => {
    const inField = /^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName);
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z' && !inField) { e.preventDefault(); e.stopPropagation(); (e.shiftKey ? doRedo : doUndo)(); return; }
    if (inField || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'n' || k === 'j') { e.preventDefault(); moveTo(current + 1); return; }
    if (k === 'p' || k === 'k') { e.preventDefault(); moveTo(current - 1); return; }
    const c = conflictAtFocus();
    if (!c) return;
    const o = choicesFor(c, W).find(x => x.key === k);
    if (!o) return;
    e.preventDefault();
    current = m.conflicts.indexOf(c);
    if (o.id === 'edit') { editing = c.id; draw(`${c.id}:ta`); return; }
    choose(c, o.id);
  });
  accept.addEventListener('click', async () => {
    if (!m.gate().ok || busy) return;
    busy = true; accept.disabled = true;
    try { await onAccept(m.text(), m); }
    catch (err) { say('Not accepted: ' + (err?.message || err)); }
    finally { busy = false; if (open) draw(); }
  });

  const api = {
    element,
    get isOpen() { return open; },
    get model() { return m; },
    open() {
      open = true; element.hidden = false; current = 0; editing = null;
      draw();
      const total = m.conflicts.length;
      (total || m.extras().length ? heading : (accept.disabled ? heading : accept)).focus();
      say(`${title}. ${summary.textContent}` + (total ? ' N moves to the next conflict.' : ''));
    },
    close() { if (!open) return; open = false; element.hidden = true; },
    /** A second round: a new model (decisions carried over by createMergeModel); said once. */
    setModel(next, message) {
      m = next; editing = null; current = Math.min(current, Math.max(0, m.conflicts.length - 1));
      if (open) { draw(); if (message) say(message); }
    },
    setIntro(text) { introP.textContent = text; },
    /** The host's item changed: { chosen, resolved, summary }. */
    updateExtraItem(xid, patch) { const ok = m.updateExtra(xid, patch); if (ok && open) draw(); return ok; },
    say
  };
  return api;
}
