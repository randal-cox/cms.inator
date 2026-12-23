/* cms.inator's site kit: a cover drawn from an article's name, so every article has a picture of its own with nobody
   drawing it. The same name always gives the same picture. */
const PALETTES = [
  ['#0f2a3d', '#1d4e63', '#3b7f88', '#8fbfb0', '#f3dcae', '#e8875a'], ['#1b1f3b', '#34406b', '#5c6fa3', '#a9b7d1', '#f6e7cf', '#f2b04c'],
  ['#23302b', '#3f5a4b', '#6f8f72', '#b5c4a0', '#f1ead2', '#d9683c'], ['#2d1e2f', '#5b3a55', '#94617a', '#d3a19a', '#f8e2cb', '#f5c25b'],
  ['#112b3c', '#205375', '#4f8ba8', '#a7c9d2', '#efefef', '#f66b0e'], ['#2b2118', '#5a4632', '#93765a', '#cdb698', '#f4ead9', '#3f7f86']
];
function random(seed) {
  let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}
const n = x => x.toFixed(1);

/** @param {string} seed  @param {'sea' | 'map' | 'night'} [kind]  @returns an SVG document */
export function cover(seed, kind) {
  const r = random(seed); r(); r();
  const p = PALETTES[Math.floor(r() * PALETTES.length)], W = 1200, H = 675, out = [];
  kind ??= ['sea', 'map', 'night'][Math.floor(r() * 3)];
  if (kind === 'map') {
    out.push(`<rect width="${W}" height="${H}" fill="${p[4]}"/>`);
    for (const [cx, cy, size, fill] of [[W * (.2 + r() * .25), H * (.35 + r() * .3), 330, p[3]], [W * (.65 + r() * .2), H * (.3 + r() * .4), 260, p[2]]]) {
      const waves = [2, 3, 5].map(k => [k, r() * 6.28, (.05 + r() * .13) / Math.sqrt(k - 1)]);
      for (let ring = 7; ring >= 1; ring--) {
        const pts = Array.from({ length: 72 }, (_, i) => { const a = i / 72 * 6.2832, k = size * ring / 7 * (1 + waves.reduce((s, [f, o, m]) => s + m * Math.sin(f * a + o + ring * .12), 0)); return `${n(cx + k * 1.25 * Math.cos(a))} ${n(cy + k * .8 * Math.sin(a))}`; });
        out.push(`<path d="M${pts.join('L')}Z" fill="${ring === 7 ? fill : 'none'}" fill-opacity=".45" stroke="${p[0]}" stroke-opacity="${ring % 3 === 1 ? .8 : .35}" stroke-width="${ring % 3 === 1 ? 3 : 1.5}"/>`);
      }
    }
    let x = -20, y = H * (.2 + r() * .6); const way = [`M${n(x)} ${n(y)}`];
    while (x < W) { x += 90 + r() * 80; y = Math.max(60, Math.min(H - 60, y + (r() - .5) * 190)); way.push(`L${n(x)} ${n(y)}`); }
    out.push(`<path d="${way.join('')}" fill="none" stroke="${p[5]}" stroke-width="6" stroke-dasharray="4 18" stroke-linecap="round" stroke-linejoin="round"/>`);
  } else {
    const night = kind === 'night', sun = [W * (.18 + r() * .64), H * (.2 + r() * .22)];
    out.push(`<rect width="${W}" height="${H}" fill="${night ? p[0] : p[4]}"/>`);
    if (night) {
      for (let i = 0; i < 90; i++) out.push(`<circle cx="${n(r() * W)}" cy="${n(r() * H * .6)}" r="${n(.8 + r() * 2)}" fill="${p[4]}" fill-opacity="${n(.3 + r() * .7)}"/>`);
      const x = W * (.2 + r() * .6), way = r() < .5 ? 1 : -1;
      out.push(`<path d="M${n(x)} 330L${n(x + way * 1300)} 90V400Z" fill="${p[5]}" fill-opacity=".28"/><path d="M${n(x - 17)} 520L${n(x - 11)} 345H${n(x + 11)}L${n(x + 17)} 520Z" fill="${p[4]}"/><rect x="${n(x - 14)}" y="318" width="28" height="27" fill="${p[5]}"/>`);
    } else out.push(`<circle cx="${n(sun[0])}" cy="${n(sun[1])}" r="${n(55 + r() * 60)}" fill="${p[5]}"/>`);
    for (let layer = 0; layer < 6; layer++) {
      const base = H * (.52 + layer * .085), a = 9 + r() * 20, f = .004 + r() * .006, o = r() * 6.28, pts = [];
      for (let x = 0; x <= W; x += 20) pts.push(`${x} ${n(base + a * Math.sin(x * f + o) + a * .4 * Math.sin(x * f * 2.7 + o))}`);
      out.push(`<path d="M0 ${H}L${pts.join('L')}L${W} ${H}Z" fill="${p[night ? [1, 1, 2, 1, 0, 0][layer] : [3, 3, 2, 2, 1, 0][layer]]}" fill-opacity="${layer < 5 ? .8 : 1}"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${out.join('')}</svg>`;
}
