// Copied unchanged from Hearth (web/src/pixelcats.ts), so Haku and Milo look the same on the TV.
// Haku and Milo as pixel art, drawn after photos of the real two. Each frame
// is built on a 96×66 grid from back to front: tail, far legs, body, near
// legs, head. Every part is lit from the top left, gets its own markings, and
// a soft line where it overlaps the part behind it; a dark outline goes round
// the whole cat. The faces are drawn pixel by pixel (FACES), because that is
// where a likeness is won or lost. No DOM here, so the same code makes the
// PNGs for Android (scripts/cats-for-android) and runs in PiDash.
//
// Haku: ginger and white, big and soft. A ginger cap that ends just under his
// eyes, split by a white blaze that widens into a white face; white bib, belly
// and legs, ginger back, thighs and tail; amber eyes, a pale pink nose.
// Milo: slim and upright, a silver tabby. Broken dark bars down his sides,
// bars on his legs, necklaces across a pale chest, a ringed tail with a black
// tip; lines on his forehead and from his eyes, big ears, yellow-green eyes
// with dark rims, a brick-red nose.
//
// Either can wear an outfit (OUTFITS), drawn on the same grid, anchored to
// the head, so it sits right in every pose.

export type CatName = 'haku' | 'milo';
export type Pose = 'walk' | 'run' | 'sit' | 'eat' | 'loaf' | 'sleep' | 'bongo';
export const FRAMES: Record<Pose, number> = { walk: 4, run: 4, sit: 1, eat: 2, loaf: 1, sleep: 2, bongo: 2 };
export const W = 96;
export const H = 66;
/** The lowest row with cat on it; the outline runs just below. */
const FLOOR = 63;

/** What the cats can wear (bought with paw points; see the game). */
export type Outfit = 'bowtie' | 'bandana' | 'bell' | 'flowers' | 'beret' | 'glasses' | 'scarf' | 'crown';
export const OUTFITS: Outfit[] = ['bowtie', 'bandana', 'bell', 'flowers', 'beret', 'glasses', 'scarf', 'crown'];

// The colours of each outfit: its main colour, a second and a third.
const OUTFIT_COLORS: Record<Outfit, [string, string, string]> = {
  bowtie: ['#7a2e5a', '#a8467f', '#5a1f42'],
  bandana: ['#e0504a', '#fff3ea', '#b53a35'],
  bell: ['#d84a4a', '#f2c443', '#a8322f'],
  flowers: ['#f49ac1', '#f7d65a', '#6fae7c'],
  beret: ['#3b3547', '#57506a', '#2a2533'],
  glasses: ['#3a2e2a', '#cfe6f2', '#3a2e2a'],
  scarf: ['#5b8fd1', '#f4efe6', '#3f6fae'],
  crown: ['#f2c443', '#e0504a', '#c89a22'],
};

type Rgb = [number, number, number];
type Pt = [number, number];
const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

// Coat colours run from the soft line between parts to the lightest: line, shade, base, light.
type Ramp = [string, string, string, string];
type Palette = { fur: Ramp; stripe: Ramp; white: Ramp } & Record<
  'outline' | 'ear' | 'earDeep' | 'nose' | 'noseDark' | 'eye' | 'eyeLight' | 'pupil' | 'rim' | 'mouth' | 'whisker' | 'hand' | 'handShade', string>;

const PALETTES: Record<CatName, Palette> = {
  haku: {
    outline: '#54301d',
    fur: ['#a9602c', '#cd8242', '#e5a05c', '#f3be82'], stripe: ['#a05524', '#b96c30', '#cf8340', '#dd9a58'],
    white: ['#bda695', '#e2d3c5', '#fdf8f1', '#ffffff'],
    ear: '#f3bfae', earDeep: '#dd9686', nose: '#ee9d98', noseDark: '#cf7674', eye: '#c99a2e', eyeLight: '#e6c455', pupil: '#24170f',
    rim: '#7a4526', mouth: '#a87768', whisker: '#fffaf2', hand: '#f3cdb4', handShade: '#d9a488',
  },
  milo: {
    outline: '#2b2a2f',
    fur: ['#66656c', '#8d8c93', '#b0afb5', '#d0cfd3'], stripe: ['#424147', '#504f56', '#605f67', '#74737b'],
    white: ['#8f8d92', '#c4c2c5', '#e6e4e4', '#f4f2f0'],
    ear: '#d3aaa2', earDeep: '#a67b76', nose: '#b9574a', noseDark: '#7e362f', eye: '#b0ad3a', eyeLight: '#d9d765', pupil: '#17160f',
    rim: '#2b2a2f', mouth: '#4f4b50', whisker: '#ffffff', hand: '#f3cdb4', handShade: '#d9a488',
  },
};

// What a pixel is made of; colours are decided at the end.
const EMPTY = 0, FUR = 1, STRIPE = 2, WHITE = 3, EAR = 4, EAR_DEEP = 5, NOSE = 6, NOSE_DARK = 7, EYE = 8, EYE_LIGHT = 9, PUPIL = 10,
  RIM = 11, MOUTH = 12, HAND = 13, HAND_SHADE = 14, GLINT = 15, BOWL = 16, BOWL_SHADE = 17, FOOD = 18, FOOD_LIGHT = 19, ACC1 = 20, ACC2 = 21, ACC3 = 22;
const LINE = 0, SHADE = 1, BASE = 2, LIGHT = 3;

type Mask = Uint8Array;

/** A smooth closed shape through the points. */
function blob(...pts: Pt[]): Mask {
  const n = pts.length, poly: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]];
    for (let s = 0; s < 8; s++) {
      const t = s / 8, at = (k: 0 | 1) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t);
      poly.push([at(0), at(1)]);
    }
  }
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > y + 0.5 !== yj > y + 0.5 && x + 0.5 < ((xj - xi) * (y + 0.5 - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) m[y * W + x] = 1;
  }
  return m;
}

function oval(cx: number, cy: number, rx: number, ry: number): Mask {
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1) m[y * W + x] = 1;
  return m;
}

/** A line whose thickness changes along the way: points are [x, y, radius]. */
function limb(...pts: [number, number, number][]): Mask {
  const m = new Uint8Array(W * H);
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0, r0] = pts[i], [x1, y1, r1] = pts[i + 1];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const px = x + 0.5 - x0, py = y + 0.5 - y0, dx = x1 - x0, dy = y1 - y0;
      const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
      const r = r0 + (r1 - r0) * t;
      if ((px - dx * t) ** 2 + (py - dy * t) ** 2 <= r * r) m[y * W + x] = 1;
    }
  }
  return m;
}

/** A smooth curve through a few points, for tails. */
function curve(pts: [number, number, number][]): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < 5; s++) {
      const t = s / 5;
      out.push([0, 1, 2].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t)) as [number, number, number]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

const union = (...ms: Mask[]): Mask => ms[0].map((_, i) => (ms.some((m) => m[i]) ? 1 : 0));

type Coat = (x: number, y: number) => number;

class Sprite {
  mat = new Uint8Array(W * H);
  tone = new Uint8Array(W * H);
  /** Pixels of the legs on the far side, drawn darker. */
  far = new Uint8Array(W * H);
  /** Where the head was drawn: the middle column's right edge and the row of the eyes. */
  head = { x: 0, y: 0 };
  whiskers: Pt[] = [];

  get(x: number, y: number) { return x < 0 || y < 0 || x >= W || y >= H ? EMPTY : this.mat[y * W + x]; }
  set(x: number, y: number, mat: number, tone = BASE) {
    if (x < 0 || y < 0 || x >= W || y > FLOOR) return;
    this.mat[y * W + x] = mat; this.tone[y * W + x] = tone; this.far[y * W + x] = 0;
  }
  rect(x0: number, y0: number, x1: number, y1: number, mat: number) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, mat);
  }
  fill(m: Mask, mat: number) { m.forEach((v, i) => { if (v) this.set(i % W, Math.floor(i / W), mat); }); }

  /**
   * Draws a furry part: `coat` says which fur grows where, the shape decides
   * the light. Above row `from` it melts into what is already there.
   */
  part(m: Mask, coat: Coat, { far = false, seam = true, depth = 3, from = 0 } = {}) {
    const has = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && m[y * W + x] === 1;
    const behind = this.mat.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!has(x, y) || y > FLOOR || (y < from && behind[y * W + x] !== EMPTY)) continue;
      const overlaps = (nx: number, ny: number) => !has(nx, ny) && nx >= 0 && ny >= 0 && nx < W && ny < H && behind[ny * W + nx] !== EMPTY;
      const onSeam = seam && (overlaps(x - 1, y) || overlaps(x + 1, y) || overlaps(x, y - 1) || overlaps(x, y + 1));
      const lit = !has(x - 1, y - 2) || !has(x, y - 2);
      const dark = !has(x + 1, y + depth) || !has(x + 2, y + 1);
      this.set(x, y, coat(x, y), onSeam ? LINE : lit ? LIGHT : dark ? SHADE : BASE);
      if (far) this.far[y * W + x] = 1;
    }
  }
}

/* ---- Markings ---- */

/** A steady "random" number for a pair of whole numbers, 0 to 1. */
const noise = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

/** Milo's side: bars that lean back towards the tail, broken into dashes, thinner lower down. */
const bars = (top: number, bottom: number, lean = 0.35): Coat => (x, y) => {
  const down = (y - top) / (bottom - top);
  if (down > 0.86) return WHITE;
  if (down < 0.1) return STRIPE; // the dark line along his spine
  const u = x + (y - top) * lean + Math.sin(y / 3.2) * 0.9;
  const bar = Math.floor(u / 6), across = u - bar * 6;
  const gap = (y + Math.floor(noise(bar, 1) * 7)) % 9 < 2;
  return !gap && across < (down < 0.55 ? 2.6 : 1.7) ? STRIPE : FUR;
};
/** Rings, for his legs. */
const rings = (from: number, to: number, every = 5): Coat => (x, y) =>
  y >= from && y <= to && (((y - from + Math.floor(x / 3)) % every) + every) % every < 2 ? STRIPE : FUR;
/** The slanting bars on his thigh when he sits or lies down. */
const thigh = (lean: number): Coat => (x, y) => {
  const u = x + y * lean, bar = Math.floor(u / 6);
  return u - bar * 6 < 1.8 && (y + Math.floor(noise(bar, 5) * 8)) % 8 > 1 ? STRIPE : FUR;
};
const plain = (mat: number): Coat => () => mat;

/** Haku's ginger, with just a hint of darker bands, as in the photos. */
const ginger = (x: number, y: number, lean = 0.4) => {
  const u = x + y * lean, band = Math.floor(u / 8);
  return u - band * 8 < 2 && (y + Math.floor(noise(band, 3) * 9)) % 11 > 3 ? STRIPE : FUR;
};

/* ---- Heads ---- */

// The left half of each face, from the outside to the middle; the right half
// mirrors it. f fur, l light, s shade, d stripe, w white, v white in shade,
// e/E ear, n/N nose, k rim of the eye, y/Y iris, p pupil, m mouth.
const FACES: Record<CatName, { rows: string[]; eyes: number }> = {
  haku: {
    eyes: 14,
    rows: [
      '...ll..........',
      '..lfff.........',
      '..lfeff........',
      '..feeeff.......',
      '..feeeeff......',
      '..feEEeeff.....',
      '..fwEEEeff.llll',
      '..fweEEefflfflf',
      '..fwweEfffdffdf',
      '..ffwwffffdffdw',
      '.lffffffdffdfdw',
      '.lfffffffdffffw',
      '.lfffkkkkffffww',
      'lfdfkyppYkfffww',
      'lffkyyppyykfwww',
      'lfdkyyppyykfwww',
      'wfffkyppykfwwww',
      'wwfffkkkkfwwwww',
      'wwwwwwwwwwwwwww',
      'wwwwwwwwwwwwwnn',
      'vwwwwwwwwwwwwNn',
      '.vwwwwwwwwwmwwm',
      '.vwwwwwwwwwwmmw',
      '..vwwwwwwwwwwww',
      '...vvwwwwwwwwww',
      '.....vvvwwwwwww',
      '........vvvvvvv',
    ],
  },
  milo: {
    eyes: 14,
    rows: [
      '..ll..........',
      '.lfff.........',
      '.lfeff........',
      '.feeeff.......',
      '.feEEeff......',
      '.feEEEeff.....',
      '.fweEEeeff....',
      '.fweEEEeffllld',
      '..fwwEEeflfdfd',
      '..ffwweffdfdfd',
      '..ffffffldfdfd',
      '..lffflfldffdf',
      '..lfffllffdffd',
      '.lfflkkkkllfff',
      '.ddlkyppYklwfs',
      '.ffkyyppyykwfs',
      '.fdkyyppyykwfs',
      '.lffkyppykwwss',
      '.dfddkkkkwwwss',
      '..dfffffwwwwss',
      '..lffffwwwwwnn',
      '..dddffwwwwwNn',
      '...ffwwwwwmwwm',
      '...sffwwwwwmmw',
      '....sffwwwwwww',
      '.....ssfwwwwww',
      '.......svvvvvv',
    ],
  },
};
const FACE_KEY: Record<string, [number, number]> = {
  f: [FUR, BASE], l: [FUR, LIGHT], s: [FUR, SHADE], d: [STRIPE, BASE], w: [WHITE, BASE], v: [WHITE, SHADE], e: [EAR, BASE], E: [EAR_DEEP, BASE],
  n: [NOSE, BASE], N: [NOSE_DARK, BASE], k: [RIM, BASE], y: [EYE, BASE], Y: [EYE_LIGHT, BASE], p: [PUPIL, BASE], m: [MOUTH, BASE],
};

type Eyes = 'open' | 'closed' | 'happy';

/** Draws the head with its eyes on row `cy`; `cx` is the first column right of the middle. */
function head(g: Sprite, name: CatName, cx: number, cy: number, eyes: Eyes = 'open') {
  const { rows, eyes: eyeRow } = FACES[name];
  cy = Math.round(cy);
  g.head = { x: cx, y: cy };
  const top = cy - eyeRow, half = rows[0].length;
  const covered = (x: number, y: number) => { const r = rows[y - top], k = x < cx ? x - cx + half : cx + half - 1 - x; return !!r && k >= 0 && k < half && r[k] !== '.'; };
  // a shadow under the chin, where the head hides the body
  for (let y = top + 12; y <= top + rows.length; y++) for (let x = cx - half - 1; x <= cx + half; x++) {
    if (!covered(x, y) && (covered(x, y - 1) || covered(x - 1, y) || covered(x + 1, y)) && [FUR, STRIPE, WHITE].includes(g.get(x, y))) g.tone[y * W + x] = LINE;
  }
  rows.forEach((row, r) => [...row].forEach((ch, i) => {
    if (ch === '.') return;
    let [mat, tone] = FACE_KEY[ch];
    if (eyes !== 'open' && 'kyYp'.includes(ch)) {
      // closed: fur over the eye, then the lid as a curve below
      [mat, tone] = [FUR, name === 'milo' ? LIGHT : BASE];
    }
    g.set(cx - half + i, top + r, mat, tone);
    g.set(cx + half - 1 - i, top + r, mat, tone);
  }));
  const outer = half - rows[eyeRow].indexOf('k'); // how far out the eye begins
  for (const right of [false, true]) {
    const at = (d: number) => (right ? cx - 1 + outer - d : cx - outer + d); // d = 0 at the outer corner
    if (eyes === 'open') { g.set(right ? cx + outer - 5 : cx - outer + 3, cy - 1, GLINT); continue; }
    const dip = eyes === 'happy' ? [2, 1, 0, 0, 0, 0, 1, 2] : [0, 1, 2, 2, 2, 2, 1, 0];
    dip.forEach((dy, d) => g.set(at(d), cy + dy, RIM));
  }
  const nose = rows.findIndex((r) => r.endsWith('nn'));
  g.whiskers = [[cx, top + nose + 1]];
}

/* ---- Poses ---- */

/** The four legs' steps: how far each paw is from under its joint, and how high. */
type Step = [dx: number, lift: number];

function walking(g: Sprite, name: CatName, f: number, running: boolean, bongo: boolean) {
  const haku = name === 'haku';
  const cycle: Step[] = running
    ? [[-11, 3], [-4, 5], [9, 1], [1, 0]]
    : [[5, 0], [0, 0], [-5, 0], [0, 3]];
  const foreCycle: Step[] = running
    ? [[12, 4], [5, 0], [-7, 3], [2, 6]]
    : cycle;
  const step = (c: Step[], shift: number): Step => (bongo ? [0, 0] : c[(f + shift) % 4]);
  const bob = running ? [-2, 0, -1, -3][f] : bongo ? [0, 1][f % 2] : [0, -1, 0, -1][f];
  const y0 = (haku ? 38 : 36) + bob; // the middle of the body
  const wag = [0, 1, 0, -1][f % 4];

  // the tail
  const tail: [number, number, number][] = haku
    ? running ? [[20, y0 - 5, 3], [12, y0 - 9, 3], [5, y0 - 9, 3.2], [2, y0 - 11, 2.6]]
      : [[20, y0 - 4, 2.8], [12, y0 - 7, 3], [8 + wag, y0 - 15, 3.2], [9 + wag, y0 - 24, 3], [13 + wag, y0 - 28, 2.4]]
    : running ? [[20, y0 - 5, 2], [12, y0 - 7, 2], [6, y0 - 6, 2], [2, y0 - 9, 1.8]]
      : [[20, y0 - 5, 2], [13, y0 - 9, 2], [10 + wag, y0 - 17, 2.1], [11 + wag, y0 - 26, 2.1], [16 + wag, y0 - 30, 1.8]];
  g.part(limb(...curve(tail)), haku ? plain(FUR) : ringedTail(tail[tail.length - 1], running));

  const hind = (x: number, [dx, lift]: Step, far: boolean) => {
    const px = x + dx, py = FLOOR - lift - 1.4, hy = y0 + 2;
    const w = haku ? 1 : 0.8;
    const hock: Pt = [px - 3.5 + (dx < 0 ? -0.5 : 0), py - 7];
    const leg = union(limb([x, hy, 7 * w], [x + 2 + dx * 0.35, hy + 9, 4.4 * w], [hock[0], hock[1], 2.5 * w], [px - 1, py - 0.6, 2.2 * w]), oval(px + 0.5, py, 3.7 * w, 2.1));
    g.part(leg, haku ? (lx, ly) => (ly > y0 + 10 - (lx - x) * 0.5 ? WHITE : FUR) : rings(Math.round(y0 + 5), FLOOR - 5, 6), { far, from: far ? 0 : y0 + 3 });
  };
  const fore = (x: number, [dx, lift]: Step, far: boolean) => {
    const px = x + dx, py = FLOOR - lift - 1.4, sy = y0 + 4;
    const w = haku ? 1 : 0.82;
    const leg = union(limb([x, sy, 5 * w], [x + dx * 0.4 - (lift ? 1 : 0), sy + 9, 3.3 * w], [px - 0.5 - (lift ? 1 : 0), py - 3, 2.5 * w], [px, py - 0.6, 2.3 * w]), oval(px + 0.8, py, 3.5 * w, 2.1));
    g.part(leg, haku ? plain(WHITE) : rings(Math.round(y0 + 6), FLOOR - 5, 6), { far, from: far ? 0 : y0 + (haku ? 3 : 2) });
  };
  const hx = haku ? 26 : 25, fx = haku ? 58 : 57;
  hind(hx + 4, step(cycle, running ? 0 : 2), true);
  fore(fx + 3, step(foreCycle, running ? 0 : 3), true);

  // the body, then the near legs over it
  const s = running ? 1 : 0;
  if (haku) {
    g.part(blob([18 - s, y0 - 4], [28, y0 - 10], [44, y0 - 9.5], [58, y0 - 11], [68 + s, y0 - 7], [69 + s, y0 + 4], [60, y0 + 11], [44, y0 + 12], [28, y0 + 10], [18 - s, y0 + 5]),
      (x, y) => (y > y0 + 6 + Math.sin(x / 5) || x > 61 - (y - y0) * 0.5 ? WHITE : ginger(x, y)), { seam: false, depth: 4 });
  } else {
    g.part(blob([18 - s, y0 - 4], [27, y0 - 8.5], [42, y0 - 7], [56, y0 - 9.5], [66 + s, y0 - 9], [67 + s, y0 + 1], [59, y0 + 8.5], [44, y0 + 6.5], [32, y0 + 5], [19 - s, y0 + 4]),
      (x, y) => (x > 63 ? FUR : bars(y0 - 9, y0 + 9)(x, y)), { seam: false });
    // a long neck, head held high
    g.part(limb([60, y0 - 3, 6.5], [66, y0 - 10, 6]), (x, y) => ((x + y * 0.4) % 6 < 1.6 && x < 66 ? STRIPE : x > 67 ? WHITE : FUR), { seam: false });
  }
  hind(hx, step(cycle, 0), false);
  fore(fx, step(foreCycle, 1), false);
  head(g, name, 72, y0 - (haku ? 12 : 17) + (running ? 3 : 0), bongo ? 'happy' : 'open');
  if (bongo) {
    const up = f % 2 === 0;
    hand(g, 26, y0 - 15 + (up ? -4 : 1));
    hand(g, 42, y0 - 15 + (up ? 1 : -4));
  }
}

/** Milo's tail: rings, closer to the end, and a dark tip. */
function ringedTail([tx, ty]: [number, number, number], flat = false): Coat {
  return (x, y) => {
    const d = Math.hypot(x - tx, y - ty);
    return d < 5 || (d > 7.5 && (flat ? x : y + 40) % 6 < 2) ? STRIPE : FUR;
  };
}

/** The hand that plays the bongo on Haku, reaching in from above. */
function hand(g: Sprite, x: number, y: number) {
  g.fill(limb([x - 5, y - 8, 2.6], [x - 2, y - 2, 2.6]), HAND);
  g.fill(limb([x - 11, y - 15, 3.8], [x - 5, y - 8, 3.4]), BOWL); // the sleeve
  g.fill(oval(x, y, 4.6, 3), HAND);
  g.fill(limb([x + 2, y, 1.6], [x + 6, y + 1.4, 1.5]), HAND);
  g.fill(limb([x - 3, y + 1, 1.4], [x - 5, y + 3, 1.3]), HAND); // the thumb
  for (const [dx, dy] of [[2, 1], [3, 1], [4, 1], [-2, 2], [-1, 2]]) g.set(Math.round(x + dx), Math.round(y + dy), HAND_SHADE);
}

function sitting(g: Sprite, name: CatName) {
  const cx = 47; // the middle; both sit facing you, as they do in the doorway
  if (name === 'haku') {
    g.part(limb(...curve([[60, 58, 3.2], [70, 60, 3.4], [78, 57, 3.4], [81, 50, 2.6]])), plain(FUR));
    // back and thighs, ginger; a white patch low on each thigh
    g.part(blob([37, 24], [32, 36], [30, 47], [31, 57], [34, 63.4], [60, 63.4], [63, 57], [64, 47], [62, 36], [57, 24]), (x, y) => ginger(x, y, x < cx ? -0.5 : 0.5), { depth: 4 });
    for (const s of [-1, 1]) {
      g.part(oval(cx + s * 13.5, 54, 7, 8.6), (_x, y) => (y > 58 ? WHITE : FUR));
      g.part(oval(cx + s * 14, 61.6, 5, 2), plain(WHITE));
    }
    g.part(blob([36, 24], [34, 33], [36, 44], [39, 54], [47, 57], [55, 54], [58, 44], [60, 33], [58, 24]), plain(WHITE), { seam: false, depth: 4 });
    for (let y = 48; y < 64; y++) for (let x = cx - 9; x < cx + 9; x++) g.set(x, y, WHITE, SHADE); // between his legs
    for (const s of [-1, 1]) g.part(union(limb([cx + s * 5.5, 42, 4], [cx + s * 5, 52, 3.4], [cx + s * 5, 60, 3.2]), oval(cx + s * 5.4, 61.2, 4.4, 2.4)), plain(WHITE), { depth: 1, from: 46 });
    head(g, name, cx, 17);
  } else {
    g.part(blob([39, 24], [35, 36], [32, 48], [30, 57], [34, 63.4], [60, 63.4], [64, 57], [62, 48], [59, 36], [55, 24]), (x, y) => bars(20, 80, x < cx ? -0.9 : 0.9)(x, y));
    for (const s of [-1, 1]) {
      g.part(oval(cx + s * 11, 55, 6, 7.8), thigh(s * 0.9));
      g.part(oval(cx + s * 11.5, 61.8, 4.2, 1.8), plain(FUR));
    }
    // the pale chest, with a necklace or two
    g.part(blob([39, 24], [38, 33], [40, 44], [42, 52], [47, 55], [52, 52], [54, 44], [56, 33], [55, 24]), (x, y) => {
      const d = Math.abs(x + 0.5 - cx), sag = y + d * 0.55;
      return (sag >= 36 && sag < 38 && d > 2.5) || (sag >= 43 && sag < 45 && d > 3.5) ? STRIPE : d > 8.5 - (y - 30) * 0.12 ? FUR : WHITE;
    }, { seam: false, depth: 4 });
    for (let y = 50; y < 64; y++) for (let x = cx - 7; x < cx + 7; x++) g.set(x, y, FUR, SHADE); // between his legs
    for (const s of [-1, 1]) g.part(union(limb([cx + s * 5, 44, 3.4], [cx + s * 4.6, 53, 3], [cx + s * 4.4, 60, 2.8]), oval(cx + s * 4.6, 61.3, 3.9, 2.2)), rings(50, 58), { depth: 1, from: 48 });
    // his tail, wrapped neatly to the side
    const tail: [number, number, number][] = [[62, 60, 2.2], [70, 61, 2.2], [76, 57, 2.1], [77, 51, 1.8]];
    g.part(limb(...curve(tail)), (x, y) => (y < 54 || x % 6 < 2 ? STRIPE : FUR));
    head(g, name, cx, 17);
  }
}

function eating(g: Sprite, name: CatName, f: number) {
  const haku = name === 'haku';
  if (haku) {
    g.part(limb(...curve([[20, 56, 3], [11, 59, 3.2], [5, 55, 3], [4, 48, 2.4]])), plain(FUR));
    g.part(blob([15, 54], [17, 41], [28, 33], [42, 33], [54, 38], [58, 50], [55, 61], [40, 63.4], [22, 63.4]), (x, y) => (x > 50 - (y - 44) * 0.4 || y > 60 ? WHITE : ginger(x, y)), { seam: false, depth: 4 });
    g.part(blob([19, 56], [23, 48], [32, 47], [38, 54], [37, 63.4], [22, 63.4]), (x, y) => (y > 57 + (30 - x) * 0.2 ? WHITE : FUR));
    g.part(oval(36, 61.4, 6.5, 2.2), plain(WHITE));
    g.part(union(limb([51, 48, 4], [51, 60, 3]), oval(52, 61.2, 4.4, 2.3)), plain(WHITE), { depth: 1 });
  } else {
    const tail: [number, number, number][] = [[22, 58, 2], [13, 61, 2.2], [6, 58, 2.1], [4, 51, 1.8]];
    g.part(limb(...curve(tail)), (x, y) => (y < 54 || x % 6 < 2 ? STRIPE : FUR));
    g.part(blob([18, 55], [20, 42], [29, 35], [42, 34], [54, 38], [57, 48], [53, 59], [40, 63.4], [24, 63.4]), (x, y) => bars(33, 74)(x, y), { seam: false, depth: 4 });
    g.part(blob([22, 57], [25, 49], [33, 48], [38, 55], [36, 63.4], [24, 63.4]), thigh(-0.6));
    g.part(oval(36, 61.6, 5.6, 2), plain(FUR));
    g.part(union(limb([51, 48, 3.4], [51, 60, 2.6]), oval(52, 61.4, 3.8, 2.1)), rings(50, 59), { depth: 1 });
  }
  head(g, name, 66, 43 + (f % 2), 'closed');
}

/** Milo's bowl, in front of whoever is eating from it, scarf and all. */
function bowl(g: Sprite) {
  g.fill(oval(74, 55.5, 13, 2.4), FOOD);
  for (const [x, y] of [[66, 54], [71, 53], [77, 54], [82, 55]]) g.rect(x, y, x + 1, y, FOOD_LIGHT);
  for (let y = 56; y <= 63; y++) { const inset = Math.floor((y - 56) / 2.5); g.rect(60 + inset, y, 87 - inset, y, y > 61 ? BOWL_SHADE : BOWL); }
}

function loafing(g: Sprite, name: CatName) {
  if (name === 'haku') {
    g.part(limb(...curve([[14, 57, 3.2], [9, 60, 3.2], [16, 61, 3], [28, 61, 2.6]])), plain(FUR));
    g.part(blob([10, 55], [14, 43], [28, 36], [46, 36], [62, 38], [73, 46], [76, 57], [70, 63.4], [40, 63.4], [15, 63.4]),
      (x, y) => (x > 64 - (y - 48) * 0.7 ? WHITE : y > 60 ? WHITE : ginger(x, y)), { seam: false, depth: 4 });
    g.part(blob([18, 57], [22, 49], [32, 47], [40, 53], [41, 63.4], [20, 63.4]), (x, y) => (y > 57 - (x - 30) * 0.3 ? WHITE : FUR)); // the thigh
    g.part(oval(44, 61.2, 6, 2.2), plain(WHITE));
    g.part(oval(66, 61, 8, 2.6), plain(WHITE)); // paws folded under his bib
    head(g, name, 65, 40, 'closed');
  } else {
    g.part(blob([11, 57], [15, 46], [28, 40], [46, 39.5], [62, 40], [71, 47], [74, 57], [69, 63.4], [40, 63.4], [15, 63.4]), bars(38, 72), { seam: false, depth: 4 });
    g.part(blob([19, 58], [23, 51], [32, 49.5], [39, 55], [40, 63.4], [20, 63.4]), thigh(-0.6));
    g.part(limb(...curve([[14, 60, 2.2], [26, 62, 2], [40, 62, 2], [48, 60.5, 1.8]])), (x) => (x > 42 || x % 6 < 2 ? STRIPE : FUR));
    g.part(oval(65, 61.4, 7, 2.3), (x) => (x < 63 && x % 4 < 2 ? STRIPE : FUR));
    head(g, name, 65, 41, 'closed');
  }
}

function sleeping(g: Sprite, name: CatName, f: number) {
  const up = f % 2; // breathing
  if (name === 'haku') {
    g.part(blob([9, 54], [16, 43 - up], [32, 37 - up], [50, 37 - up], [68, 42 - up], [79, 52], [78, 62], [60, 63.4], [30, 63.4], [12, 62]),
      (x, y) => (y > 58 && x > 40 ? WHITE : ginger(x, y)), { depth: 4 });
    g.part(blob([13, 56], [19, 47 - up], [31, 45 - up], [41, 52], [42, 63.4], [16, 63.4]), (x, y) => (y > 58 - (x - 32) * 0.3 ? WHITE : FUR));
    head(g, name, 65, 48, 'closed');
    g.part(limb(...curve([[11, 58, 3], [20, 61, 3], [36, 61, 3], [50, 60, 2.6]])), plain(FUR));
    g.part(oval(57, 61.4, 5, 2.2), plain(WHITE));
  } else {
    g.part(blob([11, 55], [18, 45 - up], [32, 40 - up], [50, 40 - up], [67, 44 - up], [76, 53], [75, 62], [60, 63.4], [30, 63.4], [13, 62]), bars(38 - up, 74), { depth: 4 });
    g.part(blob([15, 57], [21, 49 - up], [31, 47.5 - up], [40, 54], [41, 63.4], [17, 63.4]), thigh(-0.6));
    head(g, name, 64, 48, 'closed');
    g.part(limb(...curve([[13, 59, 2.2], [22, 62, 2.2], [38, 62, 2.2], [52, 61, 2]])), (x) => (x > 45 || x % 6 < 2 ? STRIPE : FUR));
    g.part(oval(58, 61.8, 4.4, 1.9), plain(FUR));
  }
}

/* ---- Outfits ---- */

/** Puts an outfit on, around the head drawn last. */
function dress(g: Sprite, name: CatName, outfit: Outfit) {
  const { x: cx, y: cy } = g.head;
  const chin = cy + 12, brow = cy - 9;
  const wide = name === 'haku' ? 11 : 9;
  // a band round the neck that follows the chin
  const band = (rows: number, mat: (x: number, y: number) => number) => {
    for (let x = cx - wide; x < cx + wide; x++) {
      const d = Math.abs(x + 0.5 - cx), y0 = chin - Math.round((d / wide) ** 2 * 3);
      for (let y = y0; y < y0 + rows; y++) g.set(x, y, y === y0 + rows - 1 ? ACC3 : mat(x, y));
    }
  };
  switch (outfit) {
    case 'bowtie':
      for (let i = 0; i < 8; i++) for (const s of [0, 1]) {
        const x = s ? cx + 1 + i : cx - 2 - i, h = 1 + Math.ceil(i / 2.2);
        for (let y = -h; y <= h; y++) g.set(x, chin + 2 + y, y === h || i === 7 ? ACC3 : y < 0 && i > 2 && i < 6 ? ACC2 : ACC1);
      }
      g.rect(cx - 2, chin, cx + 1, chin + 4, ACC3); g.rect(cx - 1, chin + 1, cx, chin + 2, ACC2);
      break;
    case 'bandana':
      band(3, () => ACC1);
      for (let i = 0; i < 9; i++) for (let x = cx - 9 + i; x < cx + 9 - i; x++) g.set(x, chin + 2 + i, x < cx - 8 + i || x > cx + 7 - i ? ACC3 : ACC1);
      for (const [dx, dy] of [[-5, 3], [3, 3], [-1, 5], [-3, 7], [1, 8], [-8, 0], [7, 0]]) { g.set(cx + dx, chin + dy, ACC2); g.set(cx + dx + 1, chin + dy, ACC2); }
      break;
    case 'bell':
      band(3, () => ACC1);
      g.fill(oval(cx, chin + 5, 3.2, 3.2), ACC2);
      g.rect(cx - 2, chin + 5, cx + 1, chin + 5, ACC3); g.rect(cx - 1, chin + 6, cx, chin + 7, ACC3);
      g.set(cx - 2, chin + 3, GLINT);
      break;
    case 'scarf':
      band(5, (x) => (((x - cx) % 5) + 5) % 5 < 2 ? ACC2 : ACC1);
      for (let y = chin + 3; y < chin + 14; y++) for (let x = cx - 9; x < cx - 3; x++) g.set(x, y, y > chin + 11 ? (x % 2 ? ACC1 : ACC3) : (y - chin) % 5 < 2 ? ACC2 : x === cx - 4 ? ACC3 : ACC1);
      break;
    case 'flowers':
      for (let i = -9; i <= 8; i++) g.set(cx + i, brow - 1 + Math.round((i / 9) ** 2 * 2), ACC3);
      for (const [fx, fy] of [[-9, 1], [-5, -1], [-1, -2], [4, -1], [8, 1]]) {
        const x = cx + fx, y = brow + fy;
        g.rect(x - 1, y - 2, x + 1, y + 2, ACC1); g.rect(x - 2, y - 1, x + 2, y + 1, ACC1);
        g.set(x, y, ACC2); g.set(x - 1, y, ACC2); g.set(x, y - 1, ACC2); g.set(x + 1, y, ACC2); g.set(x, y + 1, ACC2);
      }
      break;
    case 'beret':
      g.fill(oval(cx - 2, brow - 2, 11, 4.2), ACC1);
      g.fill(oval(cx - 5, brow - 3.5, 5, 1.4), ACC2);
      g.rect(cx - 9, brow + 1, cx + 6, brow + 2, ACC3);
      g.rect(cx - 2, brow - 8, cx - 1, brow - 6, ACC1);
      break;
    case 'glasses':
      for (const s of [0, 1]) {
        const x0 = s ? cx + 3 : cx - 13, x1 = x0 + 9;
        for (let x = x0 + 1; x < x1; x++) { g.set(x, cy - 3, ACC1); g.set(x, cy + 4, ACC1); }
        for (let y = cy - 2; y < cy + 4; y++) { g.set(x0, y, ACC1); g.set(x1, y, ACC1); }
        g.set(x0 + 2, cy - 2, ACC2); g.set(x0 + 1, cy - 1, ACC2);
      }
      g.rect(cx - 3, cy - 1, cx + 2, cy - 1, ACC1);
      break;
    case 'crown':
      g.rect(cx - 6, brow - 3, cx + 5, brow + 1, ACC1);
      for (const x of [cx - 6, cx - 1, cx + 4]) { g.rect(x, brow - 6, x + 1, brow - 4, ACC1); g.set(x, brow - 7, ACC2); g.set(x + 1, brow - 7, ACC2); }
      for (const x of [cx - 4, cx + 1]) g.rect(x, brow - 4, x + 2, brow - 4, ACC1);
      g.rect(cx - 6, brow + 1, cx + 5, brow + 1, ACC3);
      g.rect(cx - 1, brow - 2, cx, brow - 1, ACC2); g.set(cx - 5, brow - 1, ACC2); g.set(cx + 4, brow - 1, ACC2);
      break;
  }
}

/** Draws one frame and returns its pixels (RGBA, W×H), with an outfit on if given. */
export function drawCat(name: CatName, pose: Pose, frame = 0, outfit?: Outfit | null): Uint8ClampedArray {
  const g = new Sprite();
  const f = frame % FRAMES[pose];
  if (pose === 'walk' || pose === 'run' || pose === 'bongo') walking(g, name, f, pose === 'run', pose === 'bongo');
  else if (pose === 'sit') sitting(g, name);
  else if (pose === 'eat') eating(g, name, f);
  else if (pose === 'loaf') loafing(g, name);
  else sleeping(g, name, f);
  const acc = outfit && OUTFIT_COLORS[outfit] ? OUTFIT_COLORS[outfit].map(hex) : null;
  if (outfit && acc) dress(g, name, outfit);
  if (pose === 'eat') bowl(g);

  const pal = PALETTES[name];
  const fixed: Record<number, string> = {
    [EAR]: pal.ear, [EAR_DEEP]: pal.earDeep, [NOSE]: pal.nose, [NOSE_DARK]: pal.noseDark, [EYE]: pal.eye, [EYE_LIGHT]: pal.eyeLight, [PUPIL]: pal.pupil,
    [RIM]: pal.rim, [MOUTH]: pal.mouth, [HAND]: pal.hand, [HAND_SHADE]: pal.handShade, [GLINT]: '#ffffff',
    [BOWL]: '#c3a3ee', [BOWL_SHADE]: '#9f7fcc', [FOOD]: '#a5683a', [FOOD_LIGHT]: '#c98f5a',
  };
  const outline = hex(pal.outline);
  const out = new Uint8ClampedArray(W * H * 4);
  const put = (x: number, y: number, [r, gr, b]: Rgb, a = 255) => { out.set([r, gr, b, a], (y * W + x) * 4); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = g.get(x, y), tone = g.tone[y * W + x];
    if (v === EMPTY) {
      if (g.get(x - 1, y) || g.get(x + 1, y) || g.get(x, y - 1) || g.get(x, y + 1)) put(x, y, outline);
      continue;
    }
    let col = v === FUR ? hex(pal.fur[tone]) : v === STRIPE ? hex(pal.stripe[tone]) : v === WHITE ? hex(pal.white[tone])
      : v >= ACC1 ? acc![v - ACC1] : hex(fixed[v]);
    if (g.far[y * W + x]) col = col.map((c, i) => Math.round(c * 0.62 + outline[i] * 0.38)) as Rgb;
    put(x, y, col);
  }
  // Whiskers, where they stick out past the cat.
  if (pose !== 'sleep') for (const [cx, y] of g.whiskers) for (let i = 9; i < 21; i++) for (const row of [0, 1]) {
    const yy = y + row * 3 + Math.round((i - 9) * (row ? 0.25 : -0.12));
    for (const x of [cx + i, cx - 1 - i]) if (x >= 0 && x < W && yy >= 0 && yy < H && out[(yy * W + x) * 4 + 3] === 0) put(x, yy, hex(pal.whisker), 200);
  }
  return out;
}

/** Toys from the cats' shop, as little pixel pictures. */
export type ShopToy = 'yarn' | 'mouse' | 'fish' | 'box';
export const SHOP_TOYS: ShopToy[] = ['yarn', 'mouse', 'fish', 'box'];
export const TOY_W = 24;
export const TOY_H = 20;

const TOY_COLORS: Record<ShopToy, [string, string, string]> = {
  yarn: ['#e46a8a', '#f7a6bc', '#b9466a'],
  mouse: ['#b8b0c8', '#f4a7a8', '#8f86a3'],
  fish: ['#6fa8dc', '#f2c443', '#4a7fb3'],
  box: ['#d9a86c', '#b9864f', '#f0cf9e'],
};

/** A small canvas of shapes, for the toys. */
class Grid {
  px: Uint8Array;
  readonly w: number;
  readonly h: number;
  constructor(w = W, h = H) { this.w = w; this.h = h; this.px = new Uint8Array(w * h); }
  get(x: number, y: number) { return x < 0 || y < 0 || x >= this.w || y >= this.h ? EMPTY : this.px[y * this.w + x]; }
  set(x: number, y: number, v: number) { if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = v; }
  ellipse(cx: number, cy: number, rx: number, ry: number, v: number, only?: (old: number) => boolean) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++)
        if (((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1 && (!only || only(this.get(x, y)))) this.set(x, y, v);
  }
  rect(x0: number, y0: number, x1: number, y1: number, v: number) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, v);
  }
  tri(a: [number, number], b: [number, number], c: [number, number], v: number) {
    const sign = (p: [number, number], q: [number, number], r: [number, number]) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
    for (let y = Math.min(a[1], b[1], c[1]); y <= Math.max(a[1], b[1], c[1]); y++)
      for (let x = Math.min(a[0], b[0], c[0]); x <= Math.max(a[0], b[0], c[0]); x++) {
        const p: [number, number] = [x + 0.5, y + 0.5];
        const d1 = sign(p, a, b), d2 = sign(p, b, c), d3 = sign(p, c, a);
        if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) this.set(x, y, v);
      }
  }
  /** A thick line through points (a brush of radius r). */
  path(points: [number, number][], r: number, v: number) {
    for (let i = 0; i < points.length - 1; i++) {
      const [x0, y0] = points[i], [x1, y1] = points[i + 1];
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
      for (let s = 0; s <= steps; s++) this.ellipse(x0 + ((x1 - x0) * s) / steps, y0 + ((y1 - y0) * s) / steps, r, r, v);
    }
  }
}

export function drawToy(toy: ShopToy): Uint8ClampedArray {
  const g = new Grid(TOY_W, TOY_H);
  switch (toy) {
    case 'yarn':
      g.ellipse(11, 11, 7, 7, ACC1);
      for (let i = -6; i <= 6; i += 3) g.path([[11 + i, 5], [11 + i - 3, 17]], 0.6, ACC3);
      g.path([[17, 14], [20, 16], [22, 15]], 0.6, ACC2);
      break;
    case 'mouse':
      g.ellipse(11, 13, 7, 4.5, ACC1);
      g.ellipse(6, 9, 2.4, 2.4, ACC1); g.ellipse(6, 9, 1.2, 1.2, ACC2);
      g.set(5, 12, PUPIL); g.set(4, 14, ACC2);
      g.path([[18, 14], [21, 12], [22, 9]], 0.6, ACC3);
      break;
    case 'fish':
      g.ellipse(10, 10, 7, 4.5, ACC1);
      g.tri([16, 10], [22, 5], [22, 15], ACC3);
      g.set(6, 9, PUPIL); g.rect(9, 7, 9, 12, ACC2); g.rect(12, 7, 12, 12, ACC2);
      break;
    case 'box':
      g.rect(3, 8, 20, 18, ACC1);
      g.rect(3, 8, 20, 9, ACC3);
      g.tri([3, 8], [0, 4], [8, 6], ACC2);
      g.tri([20, 8], [23, 4], [15, 6], ACC2);
      g.rect(10, 12, 13, 12, ACC2);
      break;
  }
  const cols = TOY_COLORS[toy].map(hex);
  const out = new Uint8ClampedArray(TOY_W * TOY_H * 4);
  const ink = hex('#2b1b24');
  for (let y = 0; y < TOY_H; y++) for (let x = 0; x < TOY_W; x++) {
    const v = g.get(x, y);
    const i = (y * TOY_W + x) * 4;
    let col: Rgb | null = null;
    if (v === EMPTY) {
      if ([g.get(x - 1, y), g.get(x + 1, y), g.get(x, y - 1), g.get(x, y + 1)].some((n) => n !== EMPTY)) col = ink;
    } else col = v === ACC1 ? cols[0] : v === ACC2 ? cols[1] : v === ACC3 ? cols[2] : ink;
    if (col) { out[i] = col[0]; out[i + 1] = col[1]; out[i + 2] = col[2]; out[i + 3] = 255; }
  }
  return out;
}
