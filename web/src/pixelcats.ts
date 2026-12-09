// Copied unchanged from Hearth (web/src/pixelcats.ts), so Haku and Milo look the same on the TV.
// Haku and Milo as pixel art. Each frame is drawn from simple shapes on a
// 64×44 grid, then shaded and outlined the way a sprite artist would: a
// highlight along the top, shade underneath, tabby stripes, and a dark
// outline around everything. No DOM here, so the same code makes the PNGs
// for Android (scripts/cats-for-android) and runs in PiDash.
//
// Haku: orange tabby, white blaze, muzzle, chest, belly and legs, pink nose.
// Milo: slimmer and elegant, a silver mackerel tabby: fine wavy stripes, a darker
// line down his spine, rings on his tail, an "M" on his forehead, yellow-green eyes.
//
// Either can wear an outfit (OUTFITS), drawn on the same grid, anchored to
// the head, so it sits right in every pose.

export type CatName = 'haku' | 'milo';
export type Pose = 'walk' | 'run' | 'sit' | 'eat' | 'loaf' | 'sleep' | 'bongo';
export const FRAMES: Record<Pose, number> = { walk: 4, run: 4, sit: 1, eat: 2, loaf: 1, sleep: 2, bongo: 2 };
export const W = 64;
export const H = 44;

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
const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const PALETTES: Record<CatName, Record<string, string>> = {
  haku: {
    outline: '#4a2a1a', fur: '#e8913a', light: '#f7b46c', shade: '#c66a20', far: '#d8c0a6', stripe: '#c9681c',
    white: '#fffaf2', whiteShade: '#e9d6c2', ear: '#f4a7a8', nose: '#ef8794', eye: '#d9a23a', pupil: '#2b1b10',
    hand: '#f6d5c0', blush: '#f6b3ad', whisker: '#fff4e6', bowl: '#c3a3ee', food: '#b97a46',
  },
  milo: {
    outline: '#2f2b29', fur: '#b9b5ae', light: '#dcd9d3', shade: '#908b85', far: '#88837d', stripe: '#7b756f', spine: '#625d58',
    white: '#eee8de', whiteShade: '#cfc7ba', ear: '#e7ada1', nose: '#d68673', eye: '#c8c24a', pupil: '#1f1d14',
    hand: '#f6d5c0', blush: '#eab4aa', whisker: '#f4f1ec', bowl: '#c3a3ee', food: '#b97a46',
  },
};

// Region ids drawn into the grid; colours are decided afterwards.
const EMPTY = 0, FUR = 1, WHITE = 2, EAR = 3, NOSE = 4, EYE = 5, PUPIL = 6, LINE = 7, HAND = 8, BOWL = 9, FOOD = 10,
  STRIPE = 11, FAR = 12, BLUSH = 13, ACC1 = 14, ACC2 = 15, ACC3 = 16;

class Grid {
  px: Uint8Array;
  /** Where the head was drawn, for outfits. */
  head = { x: 0, y: 0 };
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

type Face = { closed?: boolean; happy?: boolean };

function head(g: Grid, name: CatName, cx: number, cy: number, face: Face = {}) {
  g.head = { x: cx, y: cy };
  const r = name === 'haku' ? 8.5 : 7.6;
  // ears
  g.tri([cx - 7, cy - 3], [cx - 5, cy - 12], [cx - 1, cy - 6], FUR);
  g.tri([cx + 1, cy - 6], [cx + 5, cy - 12], [cx + 7, cy - 3], FUR);
  g.tri([cx - 5, cy - 5], [cx - 4, cy - 9], [cx - 2, cy - 6], EAR);
  g.tri([cx + 2, cy - 6], [cx + 4, cy - 9], [cx + 5, cy - 5], EAR);
  g.ellipse(cx, cy, r, r - 0.8, FUR);
  if (name === 'haku') {
    // white blaze down the nose and a white muzzle
    g.tri([cx - 1, cy - 7], [cx + 1, cy - 7], [cx, cy + 1], WHITE);
    g.rect(cx - 1, cy - 4, cx, cy, WHITE);
    g.ellipse(cx, cy + 3.5, 5.2, 3.6, WHITE);
  } else {
    g.ellipse(cx, cy + 3.5, 4.6, 3.2, WHITE);
    // the tabby "M"
    for (const [dx, dy] of [[-3, -3], [-3, -4], [-2, -5], [-1, -4], [0, -5], [1, -4], [2, -5], [3, -4], [3, -3]]) g.set(cx + dx, cy + dy, STRIPE);
    for (const dy of [0, 2]) { g.set(cx - 7, cy + dy, STRIPE); g.set(cx - 6, cy + dy, STRIPE); g.set(cx + 6, cy + dy, STRIPE); g.set(cx + 7, cy + dy, STRIPE); }
  }
  // eyes
  for (const ex of [cx - 4, cx + 3]) {
    if (face.closed || face.happy) {
      if (face.happy) { g.set(ex, cy, LINE); g.set(ex + 1, cy - 1, LINE); g.set(ex + 2, cy, LINE); }
      else { g.set(ex, cy, LINE); g.set(ex + 1, cy + 1, LINE); g.set(ex + 2, cy, LINE); }
    } else {
      g.rect(ex, cy - 2, ex + 1, cy, EYE);
      g.set(ex + 1, cy - 2, PUPIL); g.set(ex + 1, cy - 1, PUPIL);
    }
  }
  g.set(cx - 6, cy + 2, BLUSH); g.set(cx + 6, cy + 2, BLUSH);
  // nose and mouth
  g.set(cx, cy + 2, NOSE); g.set(cx - 1, cy + 2, NOSE); g.set(cx, cy + 3, NOSE);
  g.set(cx - 1, cy + 4, LINE); g.set(cx + 1, cy + 4, LINE);
}

function walking(g: Grid, name: CatName, f: number, running: boolean, bongo: boolean) {
  const chubby = name === 'haku';
  const bob = running ? [0, -1, -2, -1][f] : bongo ? [0, -1][f % 2] : [0, -1, 0, -1][f];
  // Milo stands taller on longer legs.
  const by = (chubby ? 25 : 23) + bob;
  const legTop = by + 3;
  const leg = (x: number, dx: number, lift: number, v: number) => {
    if (running) {
      g.path([[x, legTop], [x + dx, 39 - lift]], chubby ? 1.8 : 1.3, v);
      g.ellipse(x + dx + 1, 40 - lift, 2.6, 1.4, v === FAR ? FAR : name === 'haku' ? WHITE : FUR);
    } else if (chubby) {
      g.rect(x - 1 + Math.round(dx / 2), legTop, x + 2 + Math.round(dx / 2), 40 - lift, v);
      g.rect(x - 1 + dx, 40 - lift, x + 3 + dx, 41 - lift, v === FAR ? FAR : WHITE);
    } else {
      // Milo: slim legs, neat little paws.
      g.rect(x + Math.round(dx / 2), legTop, x + 1 + Math.round(dx / 2), 40 - lift, v);
      g.rect(x + dx, 40 - lift, x + 2 + dx, 41 - lift, v);
    }
  };
  const legV = name === 'haku' ? WHITE : FUR;
  // far legs first, darker
  const walkDx = [[-2, 2], [0, 0], [2, -2], [0, 0]][f];
  const runDx = [[-6, 6], [-2, 3], [6, -6], [3, -2]][f];
  const [a, b] = running ? runDx : bongo ? [0, 0] : walkDx;
  // tail
  const wag = [0, 1, 0, -1][f % 4];
  if (chubby) g.path(running ? [[13, by - 2], [7, by - 5], [2, by - 7]] : [[13, by - 1], [8, by - 6], [8 + wag, by - 13], [11 + wag, by - 16]], 1.7, FUR);
  // Milo's tail: long and thin, an elegant S.
  else g.path(running ? [[14, by - 1], [8, by - 3], [3, by - 3], [0, by - 5]] : [[14, by - 1], [10, by - 6], [9 + wag, by - 12], [10 + wag, by - 17], [13 + wag, by - 19]], 1.25, FUR);
  leg(17, b, a < 0 ? 1 : 0, FAR);
  leg(35, a, b < 0 ? 1 : 0, FAR);
  // body
  if (chubby) g.ellipse(27, by, 17, 9, FUR);
  else {
    // Milo: a deep chest, a narrow tucked-in waist, neat hips; long and lean.
    const stretch = running ? 2 : 0;
    g.ellipse(36 + stretch / 2, by + 0.5, 7.5, 6.2, FUR); // chest
    g.ellipse(18 - stretch / 2, by - 0.5, 6.5, 5.2, FUR); // hips
    g.path([[19, by - 3.5], [27, by - 3], [35, by - 4]], 3.4, FUR); // the line of the back
    g.path([[20, by + 2.5], [27, by + 2.5], [33, by + 3]], 2.3, FUR); // the belly, gently tucked
  }
  if (name === 'haku') {
    g.ellipse(28, by + 6, 13, 3.6, WHITE, (o) => o === FUR);
    g.ellipse(39, by + 1, 5, 6, WHITE, (o) => o === FUR);
  } else {
    g.ellipse(38, by + 3.5, 4.5, 2.6, WHITE, (o) => o === FUR);
    // a long, slender neck, head held high
    g.path([[39, by - 3], [44, by - 9]], 3.1, FUR);
  }
  // near legs
  leg(21, a, b < 0 ? 1 : 0, legV);
  leg(39, b, a < 0 ? 1 : 0, legV);
  head(g, name, chubby ? 46 : 47, by - (chubby ? 9 : 12) + (running ? 2 : 0), { happy: bongo });
  if (bongo) {
    const up = f % 2 === 0;
    g.ellipse(19, by - 12 + (up ? -2 : 1), 4, 2.4, HAND);
    g.ellipse(30, by - 12 + (up ? 1 : -2), 4, 2.4, HAND);
  }
}

function sitting(g: Grid, name: CatName, f: number, eating: boolean) {
  if (name === 'haku') {
    g.path([[24, 41], [15, 40], [11, 36], [12, 31]], 1.7, FUR);
    g.ellipse(30, 31, 11, 11, FUR);
    g.rect(19, 36, 41, 41, FUR);
    g.ellipse(30, 41, 11, 1.2, EMPTY);
    g.ellipse(31, 32, 6.5, 9, WHITE, (o) => o === FUR);
    // front legs and paws
    g.rect(26, 31, 28, 40, WHITE);
    g.rect(33, 31, 35, 40, WHITE);
    g.rect(25, 40, 29, 41, WHITE);
    g.rect(32, 40, 36, 41, WHITE);
  } else {
    // Milo sits up straight, slim, his tail wrapped round his paws.
    g.ellipse(30, 28, 7.5, 9, FUR);
    g.ellipse(30, 36, 10, 6, FUR);
    g.rect(21, 37, 39, 41, FUR);
    g.ellipse(30, 41, 10, 1.2, EMPTY);
    g.ellipse(31, 31, 3.6, 7.5, WHITE, (o) => o === FUR);
    g.rect(27, 29, 28, 40, FUR);
    g.rect(33, 29, 34, 40, FUR);
    g.rect(26, 40, 29, 41, FUR);
    g.rect(32, 40, 35, 41, FUR);
    g.path([[24, 41], [32, 42], [40, 41], [44, 38]], 1.3, FUR);
  }
  if (eating) {
    head(g, name, 41, (name === 'haku' ? 26 : 25) + (f % 2), { closed: true });
    g.rect(44, 37, 59, 41, BOWL);
    g.rect(45, 36, 58, 36, FOOD);
    g.rect(46, 35, 52, 35, FOOD);
  } else {
    head(g, name, 31, name === 'haku' ? 15 : 13, {});
  }
}

function loafing(g: Grid, name: CatName) {
  if (name === 'haku') g.ellipse(29, 34, 20, 9, FUR);
  else g.ellipse(29, 35, 18, 7.5, FUR);
  g.rect(9, 38, 49, 41, FUR);
  g.ellipse(29, 41.5, 21, 1, EMPTY);
  if (name === 'haku') g.ellipse(41, 37, 8, 5, WHITE, (o) => o === FUR);
  g.ellipse(46, 40, 3, 1.4, name === 'haku' ? WHITE : FUR);
  g.ellipse(40, 40, 3, 1.4, name === 'haku' ? WHITE : FUR);
  head(g, name, 46, 27, { closed: true });
}

function sleeping(g: Grid, name: CatName, f: number) {
  const breathe = f % 2;
  if (name === 'haku') g.ellipse(30, 34 - breathe * 0.5, 22, 9 + breathe * 0.5, FUR);
  else g.ellipse(30, 35 - breathe * 0.5, 20, 7.5 + breathe * 0.5, FUR);
  g.rect(8, 38, 52, 41, FUR);
  g.ellipse(30, 41.5, 23, 1, EMPTY);
  if (name === 'haku') g.ellipse(36, 38, 9, 3, WHITE, (o) => o === FUR);
  head(g, name, 43, 33, { closed: true });
  g.path([[9, 39], [20, 42], [36, 42], [50, 40]], 1.6, FUR);
}

/** Puts an outfit on, around the head drawn last. */
function dress(g: Grid, outfit: Outfit) {
  const { x: cx, y: cy } = g.head;
  const neck = (v: number) => {
    for (let x = cx - 5; x <= cx + 4; x++) for (const y of [cy + 6, cy + 7]) g.set(x, y, v);
  };
  switch (outfit) {
    case 'bowtie':
      g.tri([cx - 5, cy + 5], [cx - 5, cy + 10], [cx - 1, cy + 7], ACC1);
      g.tri([cx + 4, cy + 5], [cx + 4, cy + 10], [cx, cy + 7], ACC1);
      g.set(cx - 4, cy + 6, ACC2); g.set(cx + 3, cy + 6, ACC2);
      g.rect(cx - 1, cy + 6, cx, cy + 8, ACC3);
      break;
    case 'bandana':
      neck(ACC1);
      g.tri([cx - 5, cy + 7], [cx + 4, cy + 7], [cx - 1, cy + 12], ACC1);
      for (const [dx, dy] of [[-3, 8], [1, 8], [-1, 10], [-4, 6], [2, 6]]) g.set(cx + dx, cy + dy, ACC2);
      break;
    case 'bell':
      neck(ACC1);
      g.ellipse(cx - 0.5, cy + 9.5, 2, 2, ACC2);
      g.set(cx - 1, cy + 10, ACC3);
      break;
    case 'scarf':
      for (let x = cx - 6; x <= cx + 5; x++) for (const y of [cy + 5, cy + 6, cy + 7]) g.set(x, y, (x + y) % 3 === 0 ? ACC2 : ACC1);
      g.rect(cx - 6, cy + 8, cx - 4, cy + 13, ACC1);
      g.set(cx - 5, cy + 10, ACC2); g.set(cx - 5, cy + 12, ACC2);
      break;
    case 'flowers':
      for (const [fx, fy] of [[cx - 5, cy - 7], [cx, cy - 9], [cx + 5, cy - 7]]) {
        g.set(fx - 1, fy + 1, ACC3); g.set(fx + 1, fy + 1, ACC3);
        g.set(fx, fy - 1, ACC1); g.set(fx - 1, fy, ACC1); g.set(fx + 1, fy, ACC1); g.set(fx, fy + 1, ACC1);
        g.set(fx, fy, ACC2);
      }
      break;
    case 'beret':
      g.ellipse(cx - 1.5, cy - 7.5, 6.5, 2.4, ACC1);
      g.rect(cx - 6, cy - 7, cx + 3, cy - 7, ACC3);
      g.set(cx - 1, cy - 10, ACC2); g.set(cx - 1, cy - 11, ACC1);
      break;
    case 'glasses':
      for (const ex of [cx - 4, cx + 3]) {
        g.rect(ex - 1, cy - 3, ex + 2, cy - 3, ACC1);
        g.rect(ex - 1, cy + 1, ex + 2, cy + 1, ACC1);
        g.rect(ex - 1, cy - 2, ex - 1, cy, ACC1);
        g.rect(ex + 2, cy - 2, ex + 2, cy, ACC1);
      }
      g.set(cx, cy - 2, ACC1); g.set(cx - 1, cy - 2, ACC1);
      break;
    case 'crown':
      g.rect(cx - 3, cy - 9, cx + 3, cy - 8, ACC1);
      for (const dx of [-3, 0, 3]) { g.set(cx + dx, cy - 10, ACC1); g.set(cx + dx, cy - 11, ACC1); }
      g.set(cx - 2, cy - 10, ACC1); g.set(cx + 2, cy - 10, ACC1);
      g.set(cx, cy - 9, ACC2);
      g.rect(cx - 3, cy - 8, cx + 3, cy - 8, ACC3);
      break;
  }
}

/** Draws one frame and returns its pixels (RGBA, W×H), with an outfit on if given. */
export function drawCat(name: CatName, pose: Pose, frame = 0, outfit?: Outfit | null): Uint8ClampedArray {
  const g = new Grid();
  const f = frame % FRAMES[pose];
  if (pose === 'walk' || pose === 'run' || pose === 'bongo') walking(g, name, f, pose === 'run', pose === 'bongo');
  else if (pose === 'sit' || pose === 'eat') sitting(g, name, f, pose === 'eat');
  else if (pose === 'loaf') loafing(g, name);
  else sleeping(g, name, f);
  if (outfit && OUTFIT_COLORS[outfit]) dress(g, outfit);
  const oc = outfit && OUTFIT_COLORS[outfit] ? OUTFIT_COLORS[outfit].map(hex) : null;

  const pal = PALETTES[name];
  const c = (k: string) => hex(pal[k]);
  const out = new Uint8ClampedArray(W * H * 4);
  const solid = (v: number) => v !== EMPTY;
  const put = (x: number, y: number, rgb: Rgb) => { const i = (y * W + x) * 4; out[i] = rgb[0]; out[i + 1] = rgb[1]; out[i + 2] = rgb[2]; out[i + 3] = 255; };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = g.get(x, y);
      if (v === EMPTY) {
        // outline: an empty pixel touching the cat
        if (solid(g.get(x - 1, y)) || solid(g.get(x + 1, y)) || solid(g.get(x, y - 1)) || solid(g.get(x, y + 1))) put(x, y, c('outline'));
        continue;
      }
      const above = g.get(x, y - 2), below = g.get(x, y + 2);
      const edgeTop = !solid(above) || above === EAR;
      const edgeBottom = !solid(below);
      let col: Rgb;
      switch (v) {
        case FUR: {
          let stripe: boolean;
          if (name === 'milo') {
            // Mackerel tabby: fine stripes that wave down his sides, broken
            // here and there, fading out before the belly; a darker line
            // down the spine.
            const wave = Math.round(Math.sin(y / 2.1 + x / 7) * 1.6);
            const k = (((x + wave) % 5) + 5) % 5;
            const gap = (x * 7 + y * 3) % 11 === 0 || (x * 3 + y * 5) % 17 === 0;
            stripe = k === 0 && !gap && !edgeTop && solid(g.get(x, y + 3)) && solid(g.get(x, y - 1));
            const spine = !solid(g.get(x, y - 2)) && solid(g.get(x, y - 1)) && solid(g.get(x, y + 4)) && pose !== 'sit' && pose !== 'eat';
            col = spine ? c('spine') : stripe ? c('stripe') : edgeTop ? c('light') : edgeBottom ? c('shade') : c('fur');
          } else {
            // Tabby bands: broad curved stripes over the back, not on the belly.
            const band = (x + Math.floor(y / 3)) % 7;
            stripe = band === 0 && !edgeBottom && !edgeTop && y < 33;
            col = stripe ? c('stripe') : edgeTop ? c('light') : edgeBottom ? c('shade') : c('fur');
          }
          // a little dither where light meets base
          if (!stripe && !edgeTop && !solid(g.get(x, y - 3)) && (x + y) % 2 === 0) col = c('light');
          break;
        }
        case FAR: col = c('far'); break;
        case STRIPE: col = c('stripe'); break;
        case WHITE: col = edgeBottom ? c('whiteShade') : c('white'); break;
        case EAR: col = c('ear'); break;
        case NOSE: col = c('nose'); break;
        case EYE: col = c('eye'); break;
        case PUPIL: col = c('pupil'); break;
        case LINE: col = c('outline'); break;
        case HAND: col = edgeBottom ? c('whiteShade') : c('hand'); break;
        case BOWL: col = edgeBottom ? c('shade') : c('bowl'); break;
        case FOOD: col = c('food'); break;
        case BLUSH: col = c('blush'); break;
        case ACC1: col = oc ? oc[0] : c('fur'); break;
        case ACC2: col = oc ? oc[1] : c('fur'); break;
        case ACC3: col = oc ? oc[2] : c('fur'); break;
        default: col = c('fur');
      }
      put(x, y, col);
    }
  }
  // Whiskers on top, past the outline.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (g.get(x, y) === NOSE && g.get(x - 1, y) === NOSE && pose !== 'sleep' && pose !== 'loaf') {
      for (let i = 0; i < 5; i++) { putA(out, x + 6 + i, y + (i > 2 ? 1 : 0), c('whisker')); putA(out, x - 7 - i, y + (i > 2 ? 1 : 0), c('whisker')); }
    }
  }
  return out;
}

function putA(out: Uint8ClampedArray, x: number, y: number, rgb: Rgb) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  if (out[i + 3] === 0) { out[i] = rgb[0]; out[i + 1] = rgb[1]; out[i + 2] = rgb[2]; out[i + 3] = 200; }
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
      g.set(5, 12, LINE); g.set(4, 14, ACC2);
      g.path([[18, 14], [21, 12], [22, 9]], 0.6, ACC3);
      break;
    case 'fish':
      g.ellipse(10, 10, 7, 4.5, ACC1);
      g.tri([16, 10], [22, 5], [22, 15], ACC3);
      g.set(6, 9, LINE); g.rect(9, 7, 9, 12, ACC2); g.rect(12, 7, 12, 12, ACC2);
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
