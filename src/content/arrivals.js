/* cms.inator: words that came into a text from somewhere other than typing: pasted, dragged in, or read from a file. The editor sees them
   arrive; what's kept, once the text is saved, is only where they are in that exact version. What the words said isn't kept again, nor where
   they came from. It's what one browser reported, so no mark means "not known", never "typed here". Runs anywhere. */
export const ARRIVED = { paste: 'Pasted in', drop: 'Dragged in', 'open-file': 'From a file', suggestion: 'Suggested by a reader' };
const LEAST = 5, MOST = 500, SEEN = 20;   // fewer words than this is a name, a link, or a turn of phrase

const enough = s => (s.match(/[\p{L}\p{N}'’]+/gu)?.length ?? 0) >= LEAST;
const lines = s => s.split(/\n+/).map(x => x.trim()).filter(enough);
const sentences = s => s.split(/(?<=[.!?…]["'”’)]*)\s+/).map(x => x.trim()).filter(enough);

/** Keeps track while someone writes. `arrived()` gives what's still in the text, as [{ kind, text }], a paragraph or sentence at a time. */
export function watchArrivals(list = []) {
  let kept = [...list]; const seen = [];
  return {
    /** The text, whenever it changes. Words that were here before, and come back, were moved. */
    changed(text) { seen.push(text); if (seen.length > SEEN) seen.shift(); },
    /** Words that just arrived; the text they're now in has already been given to changed(). */
    add({ kind, text }) { if (Object.hasOwn(ARRIVED, kind)) for (const l of lines(text)) if (!seen.slice(0, -1).some(t => t.includes(l))) kept.push({ kind, text: l }); },
    arrived(text) {
      const out = new Map();
      for (const k of kept) for (const s of text.includes(k.text) ? [k.text] : sentences(k.text)) if (text.includes(s) && !out.has(s)) out.set(s, k.kind);
      return [...out].map(([t, kind]) => ({ kind, text: t }));
    },
    load(list) { kept = Array.isArray(list) ? list : []; }
  };
}

/** Where they are in `body`, as [{ kind, start, end }]. Words the version `before` had already are left out, and so is anything that isn't there. */
export function placeArrivals(arrived, body, before) {
  if (!Array.isArray(arrived)) return [];
  const out = new Map();
  for (const a of arrived.slice(0, MOST)) {
    if (typeof a?.text !== 'string' || !Object.hasOwn(ARRIVED, String(a.kind)) || !enough(a.text) || before.includes(a.text)) continue;
    const start = body.indexOf(a.text); if (start >= 0 && !out.has(start)) out.set(start, { kind: a.kind, start, end: start + a.text.length });
  }
  return [...out.values()];
}

/**
 * Mark which pieces of a text arrived.
 * @param {{ from: number, text: string }[][]} paragraphs  As creditText gives them.
 * @param {string[]} bodies  The versions, oldest first.
 * @param {{ kind, start, end }[][]} places  For each version, what placeArrivals found.
 * @returns  Each piece that did has `arrived`: { kind, all }. `all` is false when some of its words aren't accounted for.
 */
export function markArrivals(paragraphs, bodies, places) {
  const said = places.map((list, i) => list.map(p => ({ kind: p.kind, text: bodies[i].slice(p.start, p.end) })));
  return paragraphs.map(p => p.map(piece => {
    let rest = piece.text, kind = null; const own = piece.text.trim();
    if (own) for (const s of said[piece.from] ?? []) {
      if (s.text.includes(own)) { rest = ''; kind ??= s.kind; } else if (rest.includes(s.text)) { rest = rest.replace(s.text, () => ' '); kind ??= s.kind; }
    }
    return kind ? { ...piece, arrived: { kind, all: !/[\p{L}\p{N}]/u.test(rest) } } : piece;
  }));
}
