// Articles saved for later, in this browser only: [{ url, title }], newest first. Only addresses on this site are kept.
export function saved() {
  try { const all = JSON.parse(localStorage.getItem('site:saved') ?? '[]'); return Array.isArray(all) ? all.filter(a => typeof a?.title === 'string' && /^\/(?![/\\])/.test(a.url)) : []; } catch { return []; }
}
export function setSaved(all) { try { localStorage.setItem('site:saved', JSON.stringify(all.slice(0, 200))); return true; } catch { return false; } }

// References kept while reading, in this browser only as well: [{ text, from, bibtex? }]. `from` is the page it was on.
export function kept() {
  try { const all = JSON.parse(localStorage.getItem('site:cited') ?? '[]'); return Array.isArray(all) ? all.filter(c => typeof c?.text === 'string' && /^\/(?![/\\])/.test(c.from)) : []; } catch { return []; }
}
export function setKept(all) { try { localStorage.setItem('site:cited', JSON.stringify(all.slice(0, 500))); return true; } catch { return false; } }
/** Put text on the clipboard. False if the browser won't. */
export async function copy(text) { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } }
