// draft.inator: the editor's API for hosts (a CMS that embeds it): events, the debounce on typing, and what a
// provenance event says. The pure parts, kept apart from editor.js so Node can test them (test/host.test.js).
// Plain browser JavaScript; also runs in Node.

/**
 * A small event emitter. on() returns a function that unsubscribes. A listener that throws is reported (by default
 * to the console) and doesn't stop the others, or the editor.
 * @param {{ onError?: (error: unknown, type: string) => void }} [options]
 */
export function createEmitter({ onError = (e, type) => console.error(`draft.inator: a '${type}' listener failed`, e) } = {}) {
  const listeners = new Map();
  const off = (type, fn) => { const set = listeners.get(type); if (set) set.delete(fn); };
  return {
    on(type, fn) {
      if (typeof fn !== 'function') throw new TypeError(`on('${type}', fn): fn must be a function`);
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      return () => off(type, fn);
    },
    off,
    /** Whether anything is listening: an event nobody hears needn't be built. */
    has(type) { return !!listeners.get(type)?.size; },
    emit(type, payload) {
      for (const fn of [...(listeners.get(type) || [])]) {
        try { fn(payload); } catch (e) { onError(e, type); }
      }
    }
  };
}

/**
 * The events a host can listen for: 'change', 'provenance', 'version', and 'document' (the writer changed the
 * article's document settings: { changes, paths, document, settings }; see docs/editor.md, "Document settings").
 */
export const HOST_EVENTS = Object.freeze(['change', 'provenance', 'version', 'document']);

/** Changes made as the writer types: reported once per pause, not per keystroke. */
export const DEBOUNCED = new Set(['typing', 'details']);

/**
 * The 'change' event's timing. Typing (and the Details panel) is reported once it pauses for `wait` ms; anything else
 * at once, taking any typing still waiting with it. Nothing is reported when the text is the same as last reported
 * (a change undone before the pause, or the same change seen twice).
 * @param {(payload: { text: string, source: string }) => void} emit
 * @param {object} options
 * @param {() => string} options.read  The text now (the editor's `text`).
 * @param {number} [options.wait=300]
 */
export function changeFeed(emit, { read, wait = 300, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null, pending = null, last = null;
  function send(source) {
    const text = read();
    if (text === last) return;
    last = text;
    emit({ text, source });
  }
  const feed = {
    /** The text changed; `source` says why. */
    changed(source) {
      if (DEBOUNCED.has(source)) {
        pending = source;
        clearTimer(timer);
        timer = setTimer(() => { timer = null; const s = pending; pending = null; send(s); }, wait);
        return;
      }
      clearTimer(timer); timer = null; pending = null;
      send(source);
    },
    /** Report typing still waiting now (before a save, or before a change from elsewhere lands). */
    flush() {
      if (!timer) return;
      clearTimer(timer); timer = null;
      const s = pending; pending = null; send(s);
    },
    /** The text as loaded, which isn't a change. */
    baseline(text) { last = text; }
  };
  return feed;
}

/**
 * Why the text pane changed, from its 'input' event's inputType (a <textarea>'s own, or what Tidy view sets).
 * @param {string | undefined} inputType
 */
export function inputSource(inputType) {
  if (inputType === 'historyUndo') return 'undo';
  if (inputType === 'historyRedo') return 'redo';
  if (inputType === 'insertFromPaste' || inputType === 'insertFromPasteAsQuotation') return 'paste';
  if (inputType === 'insertFromDrop' || inputType === 'deleteByDrag') return 'drop';
  return 'typing';
}

/**
 * Where text was put in: the stretch of `after` that differs from `before`. `hint`, where it went in if known (the
 * cursor when pasting), settles where a repeated letter makes the place ambiguous ("aa" pasted into "a|a").
 * @param {string} before
 * @param {string} after
 * @param {number} [hint]
 * @returns {{ start: number, end: number }}
 */
export function insertedRange(before, after, hint) {
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  if (Number.isInteger(hint) && hint >= 0 && hint < start) start = hint;
  let tail = 0;
  const room = Math.min(before.length, after.length) - start;
  while (tail < room && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail++;
  return { start, end: after.length - tail };
}

/**
 * A 'provenance' event's payload: words that came from somewhere other than typing.
 * @param {string} kind  'paste', 'drop', 'open-file', 'import', 'block', or 'insert'.
 * @param {string} text  The whole text after the change (the editor's `text`).
 * @param {{ start: number, end: number }} range  Where the words are in it.
 * @param {object} [detail]  Safe facts about where they came from (MIME types, a file name, a block's kind).
 */
export function provenance(kind, text, range, detail = {}) {
  return { kind, range: { start: range.start, end: range.end }, text: text.slice(range.start, range.end), detail: { ...detail } };
}

/**
 * The fields the editor draws a Details panel from, or null for body-only mode (the text box holds the whole text
 * given, front matter or not, and nothing is split off or rewritten).
 * @param {{ bodyOnly?: boolean, fields?: Array<object>, collection?: string }} options
 * @param {Array<{ name: string, fields: Array<object> }>} [collections]  window.DRAFT_COLLECTIONS
 */
export function detailsFields(options, collections = []) {
  if (options.bodyOnly) return null;
  const collection = options.collection && collections.find(c => c.name === options.collection);
  if (options.collection && !collection && !options.fields) throw new Error(`No collection "${options.collection}" in window.DRAFT_COLLECTIONS.`);
  return options.fields || collection?.fields || null;
}
