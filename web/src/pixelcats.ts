// Copied unchanged from Hearth (web/src/pixelcats.ts), so Haku and Milo look the same on the TV.
// Haku and Milo as pixel art. Each frame is drawn from simple shapes on a
// 64×44 grid, then shaded and outlined the way a sprite artist would: a
// highlight along the top, shade underneath, tabby stripes, and a dark
// outline around everything. No DOM here, so the same code makes the PNGs
// for Android (scripts/cats-for-android) and runs in PiDash.
//
// Haku: orange tabby, white blaze, muzzle, chest, belly and legs, pink nose.
// Milo: silver tabby with dark stripes and an "M" on his forehead, yellow-green eyes.

export type CatName = 'haku' | 'milo';
export type Pose = 'walk' | 'run' | 'sit' | 'eat' | 'loaf' | 'sleep' | 'bongo';
export const FRAMES: Record<Pose, number> = { walk: 4, run: 4, sit: 1, eat: 2, loaf: 1, sleep: 2, bongo: 2 };
export const W = 64;
export const H = 44;

type Rgb = [number, number, number];
const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const PALETTES: Record<CatName, Record<string, string>> = {
  haku: {
    outline: '#4a2a1a', fur: '#e8913a', light: '#f7b46c', shade: '#c66a20', far: '#d8c0a6', stripe: '#c9681c',
    white: '#fffaf2', whiteShade: '#e9d6c2', ear: '#f4a7a8', nose: '#ef8794', eye: '#d9a23a', pupil: '#2b1b10',
    hand: '#f6d5c0', blush: '#f6b3ad', whisker: '#fff4e6', bowl: '#c3a3ee', food: '#b97a46',
  },
  milo: {
    outline: '#2f2b29', fur: '#b7b1a8', light: '#d9d4cd', shade: '#8f8881', far: '#7d766f', stripe: '#4f4a46',
    white: '#eee8de', whiteShade: '#cfc7ba', ear: '#e7ada1', nose: '#d68673', eye: '#c8c24a', pupil: '#1f1d14',
    hand: '#f6d5c0', blush: '#eab4aa', whisker: '#f4f1ec', bowl: '#c3a3ee', food: '#b97a46',
  },
};

// Region ids drawn into the grid; colours are decided afterwards.
const EMPTY = 0, FUR = 1, WHITE = 2, EAR = 3, NOSE = 4, EYE = 5, PUPIL = 6, LINE = 7, HAND = 8, BOWL = 9, FOOD = 10,
  STRIPE = 11, FAR = 12, BLUSH = 13;

class Grid {
  px = new Uint8Array(W * H);
  get(x: number, y: number) { return x < 0 || y < 0 || x >= W || y >= H ? EMPTY : this.px[y * W + x]; }
  set(x: number, y: number, v: number) { if (x >= 0 && y >= 0 && x < W && y < H) this.px[y * W + x] = v; }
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
  const r = name === 'haku' ? 8.5 : 8;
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
  const by = 25 + bob;
  const legTop = by + 3;
  const leg = (x: number, dx: number, lift: number, v: number) => {
    if (running) {
      g.path([[x, legTop], [x + dx, 39 - lift]], 1.8, v);
      g.ellipse(x + dx + 1, 40 - lift, 2.6, 1.4, v === FAR ? FAR : name === 'haku' ? WHITE : FUR);
    } else {
      g.rect(x - 1 + Math.round(dx / 2), legTop, x + 2 + Math.round(dx / 2), 40 - lift, v);
      g.rect(x - 1 + dx, 40 - lift, x + 3 + dx, 41 - lift, v === FAR ? FAR : name === 'haku' ? WHITE : FUR);
    }
  };
  const legV = name === 'haku' ? WHITE : FUR;
  // far legs first, darker
  const walkDx = [[-2, 2], [0, 0], [2, -2], [0, 0]][f];
  const runDx = [[-6, 6], [-2, 3], [6, -6], [3, -2]][f];
  const [a, b] = running ? runDx : bongo ? [0, 0] : walkDx;
  // tail
  const wag = [0, 1, 0, -1][f % 4];
  g.path(running ? [[13, by - 2], [7, by - 5], [2, by - 7]] : [[13, by - 1], [8, by - 6], [8 + wag, by - 13], [11 + wag, by - 16]], 1.7, FUR);
  leg(17, b, a < 0 ? 1 : 0, FAR);
  leg(35, a, b < 0 ? 1 : 0, FAR);
  // body
  g.ellipse(running ? 27 : 27, by, chubby ? 17 : 16 + (running ? 2 : 0), chubby ? 9 : 8, FUR);
  if (name === 'haku') {
    g.ellipse(28, by + 6, 13, 3.6, WHITE, (o) => o === FUR);
    g.ellipse(39, by + 1, 5, 6, WHITE, (o) => o === FUR);
  } else {
    g.ellipse(28, by + 6, 12, 2.6, WHITE, (o) => o === FUR);
  }
  // near legs
  leg(21, a, b < 0 ? 1 : 0, legV);
  leg(39, b, a < 0 ? 1 : 0, legV);
  head(g, name, 46, by - 9 + (running ? 2 : 0), { happy: bongo });
  if (bongo) {
    const up = f % 2 === 0;
    g.ellipse(19, by - 12 + (up ? -2 : 1), 4, 2.4, HAND);
    g.ellipse(30, by - 12 + (up ? 1 : -2), 4, 2.4, HAND);
  }
}

function sitting(g: Grid, name: CatName, f: number, eating: boolean) {
  g.path([[24, 41], [15, 40], [11, 36], [12, 31]], 1.7, FUR);
  g.ellipse(30, 31, 11, 11, FUR);
  g.rect(19, 36, 41, 41, FUR);
  g.ellipse(30, 41, 11, 1.2, EMPTY);
  if (name === 'haku') g.ellipse(31, 32, 6.5, 9, WHITE, (o) => o === FUR);
  else g.ellipse(31, 33, 4.5, 7, WHITE, (o) => o === FUR);
  // front legs and paws
  g.rect(26, 31, 28, 40, name === 'haku' ? WHITE : FUR);
  g.rect(33, 31, 35, 40, name === 'haku' ? WHITE : FUR);
  g.rect(25, 40, 29, 41, name === 'haku' ? WHITE : FUR);
  g.rect(32, 40, 36, 41, name === 'haku' ? WHITE : FUR);
  if (eating) {
    head(g, name, 41, 26 + (f % 2), { closed: true });
    g.rect(44, 37, 59, 41, BOWL);
    g.rect(45, 36, 58, 36, FOOD);
    g.rect(46, 35, 52, 35, FOOD);
  } else {
    head(g, name, 31, 15, {});
  }
}

function loafing(g: Grid, name: CatName) {
  g.ellipse(29, 34, 20, 9, FUR);
  g.rect(9, 38, 49, 41, FUR);
  g.ellipse(29, 41.5, 21, 1, EMPTY);
  if (name === 'haku') g.ellipse(41, 37, 8, 5, WHITE, (o) => o === FUR);
  g.ellipse(46, 40, 3, 1.4, name === 'haku' ? WHITE : FUR);
  g.ellipse(40, 40, 3, 1.4, name === 'haku' ? WHITE : FUR);
  head(g, name, 46, 27, { closed: true });
}

function sleeping(g: Grid, name: CatName, f: number) {
  const breathe = f % 2;
  g.ellipse(30, 34 - breathe * 0.5, 22, 9 + breathe * 0.5, FUR);
  g.rect(8, 38, 52, 41, FUR);
  g.ellipse(30, 41.5, 23, 1, EMPTY);
  if (name === 'haku') g.ellipse(36, 38, 9, 3, WHITE, (o) => o === FUR);
  head(g, name, 43, 33, { closed: true });
  g.path([[9, 39], [20, 42], [36, 42], [50, 40]], 1.6, FUR);
}

/** Draws one frame and returns its pixels (RGBA, W×H). */
export function drawCat(name: CatName, pose: Pose, frame = 0): Uint8ClampedArray {
  const g = new Grid();
  const f = frame % FRAMES[pose];
  if (pose === 'walk' || pose === 'run' || pose === 'bongo') walking(g, name, f, pose === 'run', pose === 'bongo');
  else if (pose === 'sit' || pose === 'eat') sitting(g, name, f, pose === 'eat');
  else if (pose === 'loaf') loafing(g, name);
  else sleeping(g, name, f);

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
          // Tabby bands: broad curved stripes over the back, not on the belly.
          const band = (x + Math.floor(y / 3)) % (name === 'milo' ? 6 : 7);
          const stripe = name === 'milo'
            ? (band === 0 || band === 1) && !edgeBottom && y < 37
            : band === 0 && !edgeBottom && !edgeTop && y < 33;
          col = stripe ? c('stripe') : edgeTop ? c('light') : edgeBottom ? c('shade') : c('fur');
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
