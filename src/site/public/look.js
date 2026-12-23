// How someone likes the site to look, from this browser's own storage. Loaded before the page is drawn, so it never flashes.
try {
  const { look, size } = JSON.parse(localStorage.getItem('site:look') ?? '{}'), root = document.documentElement;
  if (['light', 'dark'].includes(look)) root.dataset.look = look;
  if (['large', 'largest'].includes(size)) root.dataset.size = size;
} catch { /* storage is off, or was changed by hand: the usual look */ }
