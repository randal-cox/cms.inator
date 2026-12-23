// Articles saved for later, in this browser only: [{ url, title }], newest first. Only addresses on this site are kept.
export function saved() {
  try { const all = JSON.parse(localStorage.getItem('site:saved') ?? '[]'); return Array.isArray(all) ? all.filter(a => typeof a?.title === 'string' && /^\/(?![/\\])/.test(a.url)) : []; } catch { return []; }
}
export function setSaved(all) { try { localStorage.setItem('site:saved', JSON.stringify(all.slice(0, 200))); return true; } catch { return false; } }
