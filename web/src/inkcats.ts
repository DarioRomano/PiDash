// Copied unchanged from Hearth (web/src/inkcats.ts), so Haku and Milo look the same on the TV.
// Haku and Milo in bold ink: flat colour inside dark outlines, like Hearth's
// own buttons and cards. Each frame is built from plain shapes and returned as
// an SVG, so it is sharp at any size. No DOM here, so the same code makes the
// pictures for Android (scripts/cats-for-android) and runs in PiDash.
//
// Haku: ginger cap and back, white blaze, face, chest, belly and legs, amber
// eyes, pink nose. Milo: a silver tabby with an "M" on his forehead, necklaces
// on a pale chest, ringed legs and tail with a dark tip, yellow-green eyes,
// brick-red nose.
//
// Either can wear an outfit (OUTFITS). It is placed from the head and the
// neck, so it sits right in every pose.

export type CatName = 'haku' | 'milo';
export type Pose = 'walk' | 'run' | 'sit' | 'eat' | 'loaf' | 'sleep' | 'bongo';
export const FRAMES: Record<Pose, number> = { walk: 4, run: 4, sit: 1, eat: 2, loaf: 1, sleep: 2, bongo: 2 };
/** The size of a picture. The cat stands on its bottom edge, facing right. */
export const W = 384;
export const H = 264;
// Where 0, 0 is in the picture: the middle of the floor. Up is negative.
const MIDDLE = 192;
const FLOOR = 259;

/** What the cats can wear (bought with paw points; see the game). */
export type Outfit = 'bowtie' | 'bandana' | 'bell' | 'flowers' | 'beret' | 'glasses' | 'scarf' | 'crown';
export const OUTFITS: Outfit[] = ['bowtie', 'bandana', 'bell', 'flowers', 'beret', 'glasses', 'scarf', 'crown'];

// The colours of each outfit: its main colour, a second and a third.
const OUTFIT_COLORS: Record<Outfit, [string, string, string]> = {
  bowtie: ['#7a2e5a', '#a8467f', '#5a1f42'],
  bandana: ['#e0504a', '#fff3ea', '#b53a35'],
  bell: ['#d84a4a', '#f2c443', '#a8322f'],
  flowers: ['#f49ac1', '#f7d65a', '#6fae7c'],
  beret: ['#5d5476', '#7d739a', '#453d5a'],
  glasses: ['#20241f', '#cfe6f2', '#20241f'],
  scarf: ['#5b8fd1', '#f4efe6', '#3f6fae'],
  crown: ['#f2c443', '#e0504a', '#c89a22'],
};

const INK = '#20241f';
type Colour = 'fur' | 'mark' | 'light' | 'white' | 'far' | 'farMark' | 'ear' | 'nose' | 'eye';
const PALETTES: Record<CatName, Record<Colour, string>> = {
  haku: {
    fur: '#f2a14e', mark: '#d97b2b', light: '#f7c086', white: '#fffdf7', far: '#cdb9a8', farMark: '#cdb9a8',
    ear: '#f1b3a6', nose: '#ea9a97', eye: '#d9a730',
  },
  milo: {
    fur: '#b9bcc4', mark: '#5a5e6b', light: '#d3d5da', white: '#ecedf0', far: '#858994', farMark: '#4b4f5a',
    ear: '#d3a79d', nose: '#b9604c', eye: '#b9bd45',
  },
};

// ---- Shapes ----

type Pt = [number, number];
type Shape = Pt[];

const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** A smooth curve through points: closed into a shape, or open. */
function smooth(pts: Pt[], closed = true, steps = 6): Shape {
  const n = pts.length;
  const at = (i: number) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const out: Shape = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const mix = (j: 0 | 1) =>
        0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t ** 2 + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3);
      out.push([mix(0), mix(1)]);
    }
  }
  if (!closed) out.push(pts[n - 1]);
  return out;
}

function oval(cx: number, cy: number, rx: number, ry: number, turn = 0): Shape {
  const cos = Math.cos(rad(turn)), sin = Math.sin(rad(turn));
  return Array.from({ length: 32 }, (_, i): Pt => {
    const x = Math.cos((i / 16) * Math.PI) * rx, y = Math.sin((i / 16) * Math.PI) * ry;
    return [cx + x * cos - y * sin, cy + x * sin + y * cos];
  });
}

/** The curve from a to b, pulled towards c. */
function arc(a: Pt, c: Pt, b: Pt, steps = 8): Shape {
  return Array.from({ length: steps + 1 }, (_, i): Pt => {
    const t = i / steps;
    const mix = (j: 0 | 1) => (1 - t) ** 2 * a[j] + 2 * t * (1 - t) * c[j] + t * t * b[j];
    return [mix(0), mix(1)];
  });
}

/** Which way a line runs at one of its points, as a unit vector. */
function along(line: Shape, i: number): Pt {
  const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}

/** A limb through points: `widths` (half the thickness) spread along it, round at both ends unless `flat`. */
function limb(pts: Pt[], widths: number[], flat = false): Shape {
  const line = smooth(pts, false);
  const last = line.length - 1;
  const left: Shape = [], right: Shape = [];
  line.forEach(([x, y], i) => {
    const [dx, dy] = along(line, i);
    const f = (i / last) * (widths.length - 1), k = Math.min(widths.length - 2, Math.floor(f));
    const w = widths[k] + (widths[k + 1] - widths[k]) * (f - k);
    left.push([x - dy * w, y + dx * w]);
    right.push([x + dy * w, y - dx * w]);
  });
  const cap = (i: number, out: 1 | -1): Shape => {
    if (flat) return [];
    const [dx, dy] = along(line, i), w = i ? widths[widths.length - 1] : widths[0];
    const from = Math.atan2(dy * out, dx * out) + Math.PI / 2;
    return Array.from({ length: 7 }, (_, k): Pt => {
      const a = from - ((k + 1) / 8) * Math.PI;
      return [line[i][0] + Math.cos(a) * w, line[i][1] + Math.sin(a) * w];
    });
  };
  return [...left, ...cap(last, 1), ...right.reverse(), ...cap(0, -1)];
}

/** One tabby stripe, pointed at both ends. */
const stripe = (pts: Pt[], w: number) => limb(pts, [0.4, w, w * 0.9, 0.4], true);

/** Rings around a limb, at these fractions of its length. */
function rings(pts: Pt[], at: number[], reach: number, w: number): Shape[] {
  const line = smooth(pts, false);
  return at.map((t) => {
    const i = Math.max(1, Math.min(line.length - 2, Math.round(t * (line.length - 1))));
    const [x, y] = line[i], [dx, dy] = along(line, i);
    return limb([[x - dy * reach, y + dx * reach], [x + dx * 2, y + dy * 2], [x + dy * reach, y - dx * reach]], [w, w * 0.75, w], true);
  });
}

/** Right half of a shape, from top to bottom, made whole. */
const mirrored = (half: Pt[]): Pt[] => [...half, ...half.filter(([x]) => x > 0.01).reverse().map(([x, y]): Pt => [-x, y])];

// ---- The cats ----

interface Mark { shape: Shape; colour: Colour }
interface Eye { shape: Shape; pupil?: Shape; glint?: Shape }
interface Part {
  kind: 'ear' | 'head' | 'body' | 'haunch' | 'leg' | 'paw' | 'tail' | 'hand' | 'bowl';
  shape: Shape;
  /** One of the cat's colours, or any other. */
  colour: Colour | `#${string}`;
  marks: Mark[];
  /** Outlined where it lies over the rest of the cat, too. */
  outlined?: boolean;
  /** Ink lines on it. */
  lines?: Shape[];
  face?: { eyes: Eye[]; nose: Shape; lines: Shape[]; whiskers: Shape[] };
}
/** Where the head is, to place what the cat wears. */
interface Place { x: number; y: number; size: number; turn: number }
interface Cat { parts: Part[]; head: Place; neck: Place }
type Eyes = 'open' | 'closed' | 'happy';

const placed = (shape: Shape, p: Place): Shape => {
  const cos = Math.cos(rad(p.turn)) * p.size, sin = Math.sin(rad(p.turn)) * p.size;
  return shape.map(([x, y]) => [p.x + x * cos - y * sin, p.y + x * sin + y * cos]);
};

/** The head: 0, 0 is between the eyes, and `look` shifts the face to the side. */
function head(name: CatName, at: Place, eyes: Eyes = 'open', look = 0): Part[] {
  const haku = name === 'haku';
  const put = (s: Shape) => placed(s, at);
  const face = (s: Shape) => put(s.map(([x, y]) => [x + look, y]));
  const parts: Part[] = [];

  const [from, outer, tip, inner, to]: Pt[] = haku
    ? [[-42, -8], [-47, -38], [-34, -57], [-18, -49], [-8, -29]]
    : [[-40, -6], [-47, -40], [-36, -61], [-17, -50], [-7, -29]];
  const ear = [...arc(from, outer, tip), ...arc(tip, inner, to)];
  const inside = ear.map(([x, y]): Pt => [-26 + (x + 25) * 0.6, -22 + (y + 22) * 0.7]);
  for (const side of [1, -1]) {
    const flip = (s: Shape) => s.map(([x, y]): Pt => [x * side, y]);
    parts.push({ kind: 'ear', shape: put(flip(ear)), colour: 'fur', marks: [{ shape: put(flip(inside)), colour: 'ear' }] });
  }

  const outline = smooth(mirrored(haku
    ? [[0, -35], [20, -33], [36, -21], [44, 0], [41, 18], [27, 31], [12, 36], [0, 37]]
    : [[0, -34], [19, -33], [34, -22], [41, -2], [37, 16], [24, 30], [11, 37], [0, 38]]));
  const marks: Mark[] = [];
  const both = (pts: Pt[], w: number) => {
    for (const side of [1, -1]) marks.push({ shape: face(stripe(pts.map(([x, y]) => [x * side, y]), w)), colour: 'mark' });
  };
  if (haku) {
    // The blaze widens into a white face, up to just under the eyes.
    marks.push({
      shape: face(smooth(mirrored([[0, -31], [3, -20], [6, -7], [10, 4], [20, 11], [34, 12], [50, 8], [52, 45], [0, 50]]))),
      colour: 'white',
    });
    both([[11, -34], [12, -25], [13, -17]], 2);
    both([[22, -32], [22, -24], [24, -16]], 2);
    both([[45, -6], [37, -3], [30, -2]], 2);
  } else {
    marks.push({ shape: face(smooth(mirrored([[0, 3], [9, 8], [19, 16], [21, 28], [12, 40]]))), colour: 'white' });
    for (const side of [1, -1]) marks.push({ shape: face(oval(side * 17, 0, 14.5, 13)), colour: 'light' });
    both([[4, -36], [5, -26], [4, -15]], 2.5);
    both([[12, -36], [12, -26], [9, -15]], 2.5);
    both([[21, -34], [21, -25], [17, -16]], 2.5);
    both([[45, -7], [37, -4], [29, 1]], 2.5);
    both([[45, 8], [36, 10], [25, 10]], 2.5);
    both([[42, 19], [34, 20], [24, 18]], 2.5);
  }

  const eye = (side: 1 | -1): Eye => {
    const x = side * 17.5;
    if (eyes === 'closed') return { shape: face(arc([x - 9, 1], [x, 9], [x + 9, 1])) };
    if (eyes === 'happy') return { shape: face(arc([x - 9, 4], [x, -9], [x + 9, 4])) };
    const almond = smooth([[-10.5, 3], [-5, -6.5], [2, -9], [8, -6], [10.5, -0.5], [6, 7], [-2, 9], [-7, 7]].map(([u, v]): Pt => [x + side * u, v]));
    return { shape: face(almond), pupil: face(oval(x, 0, 4.6, 7.2)), glint: face(oval(x + 2.6, -3.6, 1.9, 1.9)) };
  };
  const long = eyes === 'closed' ? 46 : 58;
  parts.push({
    kind: 'head', shape: put(outline), colour: 'fur', marks, outlined: true,
    face: {
      eyes: [eye(-1), eye(1)],
      nose: face(smooth([[-6, 12], [0, 11], [6, 12], [4, 16.5], [0, 19], [-4, 16.5]])),
      lines: [face([[0, 19], [0, 23]]), face(arc([0, 23], [-4, 29], [-11, 25])), face(arc([0, 23], [4, 29], [11, 25]))],
      whiskers: [-1, 1].flatMap((s) => [
        face(arc([s * 20, 19], [s * 40, 15], [s * long, 16])),
        face(arc([s * 20, 23], [s * 40, 24], [s * (long - 2), 28])),
      ]),
    },
  });
  return parts;
}

function paw(x: number, y: number, rx: number, colour: Colour, outlined = true): Part {
  const lines: Shape[] = colour === 'far' ? [] : [[[x - 1, y - 1], [x - 1.5, y + 5]], [[x + 5, y - 1], [x + 5, y + 5]]];
  return { kind: 'paw', shape: oval(x, y, rx, 7.5), colour, marks: [], outlined, lines };
}

function tail(name: CatName, pts: Pt[], widths: number[], outlined = false): Part {
  const marks: Mark[] = name === 'haku'
    ? rings(pts, [0.35, 0.55, 0.75], 14, 2).map((shape) => ({ shape, colour: 'mark' }))
    : [...rings(pts, [0.2, 0.36, 0.52, 0.68, 0.82], 16, 3.4), oval(...pts[pts.length - 1], 13, 13)].map((shape) => ({ shape, colour: 'mark' }));
  return { kind: 'tail', shape: limb(pts, widths), colour: 'fur', marks, outlined };
}

const stripes = (lines: Pt[][], w: number): Mark[] => lines.map((l) => ({ shape: stripe(l, w), colour: 'mark' }));

function sitting(name: CatName): Cat {
  const haku = name === 'haku';
  const coat: Colour = haku ? 'white' : 'fur';
  const parts: Part[] = [tail(name, [[40, -14], [78, -9], [108, -18], [119, -46], [108, -66]], [10, 10.5, 10, 9, 7])];

  const bib: Mark = {
    shape: smooth(mirrored(haku
      ? [[0, -178], [30, -175], [34, -140], [36, -105], [31, -70], [30, -30], [34, 10], [0, 12]]
      : [[0, -178], [20, -175], [27, -140], [26, -108], [16, -86], [0, -74]])),
    colour: 'white',
  };
  const necklaces: Pt[][] = haku ? [] : [1, -1].flatMap((s): Pt[][] => [
    [[s * 40, -140], [s * 22, -127], [s * 3, -128]],
    [[s * 46, -119], [s * 30, -108], [s * 8, -108]],
    [[s * 56, -97], [s * 42, -90], [s * 26, -94]],
    [[s * 60, -78], [s * 48, -72], [s * 34, -76]],
  ]);
  parts.push({
    kind: 'body',
    shape: smooth(mirrored(haku
      ? [[0, -172], [27, -170], [39, -142], [49, -112], [57, -78], [64, -42], [60, -14], [48, -1], [0, 0]]
      : [[0, -172], [24, -170], [35, -142], [46, -112], [54, -78], [61, -42], [58, -14], [46, -1], [0, 0]])),
    colour: 'fur', marks: [bib, ...stripes(necklaces, 3.1)],
  });

  for (const s of [1, -1]) {
    const bands: Pt[][] = haku
      ? [[[s * 70, -48], [s * 58, -46], [s * 46, -50]], [[s * 76, -32], [s * 62, -30], [s * 50, -33]]]
      : [[[s * 66, -58], [s * 54, -50], [s * 38, -52]], [[s * 76, -43], [s * 58, -37], [s * 38, -41]], [[s * 78, -28], [s * 58, -23], [s * 40, -27]]];
    parts.push({ kind: 'haunch', shape: oval(s * 48, -33, haku ? 25 : 24, 33, s * -6), colour: 'fur', marks: stripes(bands, haku ? 2 : 3.1), outlined: true });
    parts.push(paw(s * 51, -7, 19, coat));
  }
  for (const s of [-1, 1]) {
    const line: Pt[] = [[s * 15, -96], [s * 14, -52], [s * 14, -9]];
    parts.push({
      kind: 'leg', shape: limb(line, [11.5, 12.3, 11]), colour: coat,
      marks: haku ? [] : [bib, ...rings(line, [0.42, 0.58, 0.74, 0.88], 14, 2.2).map((shape): Mark => ({ shape, colour: 'mark' }))],
      lines: s === 1 ? [[[-25, -74], [-24.5, -40], [-24, -12]], [[25, -74], [24.5, -40], [24, -12]], [[0, -60], [0, -36], [0, -12]]] : [],
    });
  }
  parts.push(paw(-15, -7, 13.5, coat), paw(15, -7, 13.5, coat));
  const at: Place = { x: 0, y: -186, size: 0.96, turn: haku ? -3 : 3 };
  return { parts: [...parts, ...head(name, at)], head: at, neck: { x: 0, y: -146, size: 0.96, turn: 0 } };
}

// Where each foot is in a stride, from under its hip, and how high it is lifted.
interface Step { front: Pt; hind: Pt; farFront: Pt; farHind: Pt; rise: number }
const WALK: Step[] = [
  { front: [16, 0], hind: [-16, 0], farFront: [-24, 0], farHind: [18, 0], rise: 0 },
  { front: [0, 0], hind: [2, 9], farFront: [-4, 9], farHind: [2, 0], rise: 3 },
  { front: [-18, 0], hind: [14, 0], farFront: [16, 0], farHind: [-18, 0], rise: 0 },
  { front: [-2, 9], hind: [0, 0], farFront: [2, 0], farHind: [2, 9], rise: 3 },
];
const RUN: Step[] = [
  { front: [50, 22], hind: [-50, 20], farFront: [38, 34], farHind: [-36, 28], rise: 12 },
  { front: [16, 0], hind: [-20, 26], farFront: [-4, 0], farHind: [-6, 34], rise: 2 },
  { front: [-34, 18], hind: [42, 12], farFront: [-22, 26], farHind: [30, 20], rise: 7 },
  { front: [-4, 30], hind: [-10, 0], farFront: [18, 34], farHind: [-28, 0], rise: 2 },
];
const STAND: Step = { front: [2, 0], hind: [-6, 0], farFront: [-14, 0], farHind: [14, 0], rise: 0 };

function standing(name: CatName, f: number, pose: 'walk' | 'run' | 'bongo'): Cat {
  const haku = name === 'haku', running = pose === 'run';
  const step = pose === 'walk' ? WALK[f] : running ? RUN[f] : STAND;
  const coat: Colour = haku ? 'white' : 'fur';
  // The cat's back moves with each stride; its feet stay where they fall.
  const up = step.rise + (running ? -10 : 0) + (pose === 'bongo' && f === 0 ? -2 : 0);
  const body = (pts: Pt[]) => pts.map(([x, y]): Pt => [x - 9, y - up]);
  const parts: Part[] = [];

  const leg = (hip: number, [dx, lift]: Pt, front: boolean, far: boolean) => {
    const foot = hip + dx - 9, x = hip - 9, top = -88 - up;
    const line: Pt[] = front
      ? [[x, top - 2], [x + dx * 0.35 + (lift ? 7 : 1), -48 - lift * 0.8], [foot, -9 - lift]]
      : [[x, top], [x + 11 + dx * 0.35, -55 - lift * 0.5], [foot - 9, -32 - lift], [foot, -9 - lift]];
    const thick = front ? (haku ? [18, 12, 9.5] : [17, 11.5, 9.5]) : [far ? 23 : 25, 17, 10, 9];
    const marks: Mark[] = haku ? [] : rings(line, front ? [0.5, 0.65, 0.8] : [0.45, 0.62, 0.78], 20, 2.2).map((shape) => ({ shape, colour: far ? 'farMark' : 'mark' }));
    if (!front && !far) {
      if (haku) marks.push({ shape: [[-260, -46 - lift * 0.6], [x - 14, -44 - lift * 0.6], [x + 10, -57 - lift * 0.6], [260, -64 - lift * 0.6], [260, 20], [-260, 20]], colour: 'white' });
      else marks.push(...stripes([body([[-92, -82], [-72, -72], [-48, -78]])], 3.2));
    }
    parts.push({ kind: 'leg', shape: limb(line, thick), colour: far ? 'far' : front ? coat : 'fur', marks });
    parts.push(paw(foot + 6, -7 - lift, 13, far ? 'far' : coat, false));
  };

  const wag = [0, 4, 0, -4][f % 4];
  parts.push(tail(name, running
    ? body([[-80, -100], [-110, -110], [-138, -112 - wag], [-160, -124 - wag]])
    : body([[-80, -98], [-112, -100], [-137, -124], [-137 + wag / 2, -160], [-120 + wag, -180]]), [11, 10, 9.5, 9, 7]));
  leg(62, step.farFront, true, true);
  leg(-56, step.farHind, false, true);

  const marks: Mark[] = haku
    ? [
      { shape: smooth(body([[130, -150], [96, -140], [80, -108], [50, -74], [10, -66], [-30, -64], [-60, -62], [-60, -30], [40, -30], [120, -60]])), colour: 'white' },
      ...stripes([-58, -34, -10, 14, 38].map((x) => body([[x + 4, -124], [x, -108], [x - 5, -92]])), 2.4),
    ]
    : [
      { shape: smooth(body([[108, -120], [98, -96], [78, -70], [30, -59], [-30, -60], [-30, -40], [60, -40], [112, -80]])), colour: 'light' },
      { shape: limb(body([[-95, -112], [-40, -122], [20, -119], [70, -128]]), [3, 3.5, 3.5, 2], true), colour: 'mark' },
      ...stripes([-78, -59, -40, -21, -2, 17, 36, 55].map((x) => body([[x + 4, -122], [x - 1, -103], [x + 3, -88], [x - 5, -70]])), 3.3),
      ...stripes([body([[72, -132], [80, -112], [98, -104]])], 3.2),
    ];
  parts.push({
    kind: 'body',
    shape: smooth(body([[-88, -104], [-55, -119], [-5, -117], [42, -119], [72, -133], [100, -132], [108, -105], [95, -76], [62, -58], [12, -51], [-35, -54], [-75, -58], [-94, -80]])),
    colour: 'fur', marks,
  });
  leg(-66, step.hind, false, false);
  leg(77, step.front, true, false);

  const at: Place = { x: running ? 110 : 103, y: (running ? -140 : -150) - up, size: 0.88, turn: 3 };
  parts.push(...head(name, at, pose === 'bongo' ? 'happy' : 'open', 5));
  // Someone is drumming on his back.
  if (pose === 'bongo') parts.push(hand(-48, f === 0 ? -142 : -124), hand(2, f === 0 ? -124 : -142));
  return { parts, head: at, neck: { x: at.x - 10, y: at.y + 36, size: 0.88, turn: 6 } };
}

function hand(x: number, y: number): Part {
  return {
    kind: 'hand', colour: '#f6d5c0', marks: [], outlined: true,
    shape: smooth([[x - 20, y - 8], [x - 4, y - 16], [x + 14, y - 12], [x + 25, y + 1], [x + 21, y + 9], [x, y + 9], [x - 18, y + 7]]),
    lines: [[[x + 10, y + 1], [x + 20, y + 4]], [[x + 4, y + 4], [x + 13, y + 8]]],
  };
}

/** Haku's or Milo's coat over a low, rounded back. */
function backMarks(name: CatName, xs: number[], top: number): Mark[] {
  return name === 'haku'
    ? stripes(xs.filter((_, i) => i % 2 === 0).map((x) => [[x + 8, top - 6], [x + 2, top + 14], [x - 2, top + 30]]), 2.6)
    : stripes(xs.map((x) => [[x + 14, top - 8], [x + 4, top + 14], [x + 7, top + 34], [x, top + 54]]), 3.6);
}

/** The hind leg folded under a lying or crouching cat. */
function folded(name: CatName, x: number, y: number, rx: number, ry: number): Part {
  const at = (pts: Pt[]): Pt[] => pts.map(([u, v]) => [x + u * rx, y + v * ry]);
  return {
    kind: 'haunch', shape: oval(x, y, rx, ry, -6), colour: 'fur', outlined: true,
    marks: name === 'haku' ? [] : stripes([at([[-0.9, -0.45], [-0.3, -0.2], [0.2, -0.9]]), at([[-1, 0.1], [-0.2, 0.28], [0.5, -0.6]]), at([[-0.45, 0.7], [0.2, 0.65], [0.85, -0.03]])], 3.3),
  };
}

function eating(name: CatName, f: number): Cat {
  const haku = name === 'haku', coat: Colour = haku ? 'white' : 'fur';
  const parts: Part[] = [tail(name, [[-90, -20], [-122, -10], [-146, -22], [-152, -46]], [9, 10, 9, 7])];
  const marks = backMarks(name, [-72, -50, -28, -6, 16], -96);
  if (haku) marks.unshift({ shape: smooth([[110, -110], [66, -96], [40, -62], [20, -20], [-10, 10], [120, 10]]), colour: 'white' });
  parts.push({ kind: 'body', colour: 'fur', marks, shape: smooth([[-108, -24], [-100, -66], [-66, -94], [-16, -100], [30, -102], [62, -92], [72, -58], [62, -8], [30, 0], [-60, 0], [-98, -4]]) });
  parts.push(folded(name, -60, -37, 38, 36), paw(-32, -7, 20, coat));
  const line: Pt[] = [[40, -62], [40, -36], [40, -9]];
  parts.push({
    kind: 'leg', shape: limb(line, [13, 12, 11]), colour: coat, lines: [[[28.5, -50], [28.5, -30], [29, -14]]],
    marks: haku ? [] : rings(line, [0.3, 0.5, 0.7], 14, 2.2).map((shape): Mark => ({ shape, colour: 'mark' })),
  }, paw(45, -7, 14, coat));
  const at: Place = { x: 88, y: f === 0 ? -80 : -72, size: 0.88, turn: 8 };
  parts.push(...head(name, at, 'closed', 5), ...bowl());
  return { parts, head: at, neck: { x: 76, y: at.y + 33, size: 0.88, turn: 14 } };
}

/** Milo's bowl. */
function bowl(): Part[] {
  return [
    { kind: 'bowl', colour: '#b97a46', marks: [], outlined: true, shape: smooth([[72, -30], [84, -39], [98, -36], [110, -42], [124, -36], [138, -39], [148, -30], [110, -24]]) },
    { kind: 'bowl', colour: '#c3a3ee', marks: [], outlined: true, shape: [[62, -31], [158, -31], [150, -4], [146, 0], [74, 0], [70, -4]] },
  ];
}

function lying(name: CatName, f: number, asleep: boolean): Cat {
  const haku = name === 'haku', coat: Colour = haku ? 'white' : 'fur';
  // Asleep, the back rises and falls with each breath.
  const breath = asleep && f === 1 ? 1.045 : 1;
  const breathe = (pts: Pt[]) => pts.map(([x, y]): Pt => [x, y * breath]);
  const parts: Part[] = [];
  const marks = backMarks(name, [-76, -54, -32, -10, 12, 34], -92 * breath);
  if (!haku) marks.unshift({ shape: limb(breathe([[-90, -62], [-45, -89], [0, -92], [45, -84]]), [2, 3.5, 3.5, 1.5], true), colour: 'mark' });
  if (haku && !asleep) marks.unshift({ shape: smooth([[100, -90], [58, -80], [34, -44], [36, 6], [110, 8]]), colour: 'white' });
  parts.push({ kind: 'body', colour: 'fur', marks, shape: smooth(breathe([[-102, -28], [-92, -60], [-58, -85], [-10, -93], [38, -86], [78, -62], [94, -30], [84, -5], [40, 0], [-60, 0], [-94, -6]])) });
  parts.push(folded(name, -50, -33 * breath, 43, 32 * breath));

  if (asleep) {
    parts.push(paw(88, -8, 16, coat));
    const at: Place = { x: 42, y: -49 - (f === 1 ? 1.5 : 0), size: 0.9, turn: 9 };
    parts.push(...head(name, at, 'closed'));
    // The tail comes round to the nose; what the cat wears shows beside the cheek.
    parts.push(tail(name, [[-96, -22], [-72, -8], [-26, -9], [16, -9], [50, -10]], [7, 10, 10.5, 10, 8], true));
    return { parts, head: at, neck: { x: 9, y: at.y + 17, size: 0.9, turn: 55 } };
  }
  parts.push(tail(name, [[-96, -20], [-74, -8], [-40, -8], [-8, -9]], [7, 9.5, 10, 8], true));
  parts.push(paw(46, -7, 18, coat), paw(78, -7, 18, coat));
  const at: Place = { x: 62, y: -88, size: 0.92, turn: 2 };
  parts.push(...head(name, at, 'closed', 3));
  return { parts, head: at, neck: { x: 58, y: at.y + 38, size: 0.92, turn: 2 } };
}

// ---- Ink ----

const n = (v: number) => String(Math.round(v * 10) / 10);
const points = (s: Shape) => s.map(([x, y]) => `${n(x)} ${n(y)}`).join('L');
const area = (s: Shape) => `M${points(s)}Z`;
const fill = (s: Shape, colour: string) => `<path fill="${colour}" d="${area(s)}"/>`;
const line = (s: Shape, w: number, colour = INK) => `<path fill="none" stroke="${colour}" stroke-width="${w}" d="M${points(s)}"/>`;
const outline = (s: Shape, w: number) => `<path fill="none" stroke="${INK}" stroke-width="${w}" d="${area(s)}"/>`;
/** A shape with its own outline. */
const inked = (s: Shape, colour: string, w = 7.5) => outline(s, w) + fill(s, colour);

function paint(part: Part, palette: Record<Colour, string>, id: string): string {
  const colour = part.colour in palette ? palette[part.colour as Colour] : part.colour;
  let out = fill(part.shape, colour);
  const inside = part.marks.map((m) => fill(m.shape, palette[m.colour]));
  // One flat shadow along the lower right; paws are too small for it, and
  // legs run on into the body.
  if (part.kind !== 'paw' && part.kind !== 'leg') {
    const lit = part.shape.map(([x, y]): Pt => [x - 5, y - 6]);
    inside.push(`<path fill="#3b1d3a" fill-opacity=".13" fill-rule="evenodd" d="M-400-400H400V400H-400Z${area(lit)}"/>`);
  }
  if (inside.length) out += `<clipPath id="${id}"><path d="${area(part.shape)}"/></clipPath><g clip-path="url(#${id})">${inside.join('')}</g>`;
  if (part.outlined) out += outline(part.shape, 3.6);
  for (const l of part.lines ?? []) out += line(l, part.kind === 'leg' ? 3 : 2.2);
  if (part.face) {
    for (const eye of part.face.eyes) {
      if (!eye.pupil || !eye.glint) { out += line(eye.shape, 3.4); continue; }
      out += fill(eye.shape, palette.eye) + fill(eye.pupil, '#17140f') + outline(eye.shape, 3) + fill(eye.glint, '#fff');
    }
    out += fill(part.face.nose, palette.nose) + outline(part.face.nose, 2);
    for (const l of part.face.lines) out += line(l, 2.8);
    for (const l of part.face.whiskers) out += line(l, 2);
  }
  return out;
}

/**
 * What goes round the neck, under the chin: 0, 0 is just below it. The
 * band is `reach` wide to each side, and stays on the cat's `coat`.
 */
function neckwear(outfit: Outfit, at: Place, coat: Shape, reach: number): string {
  const [a, b, c] = OUTFIT_COLORS[outfit];
  const put = (s: Shape) => placed(s, at);
  const band = (w: number, stripes: Shape[] = []) => {
    const shape = put(limb([[-reach, -reach * 0.44], [-28, -4], [0, 2], [28, -4], [reach, -reach * 0.44]], [w, w, w, w, w], true));
    return `<clipPath id="neck"><path d="${area(coat)}"/></clipPath><g clip-path="url(#neck)">${inked(shape, a)}${stripes.map((s) => fill(put(s), b)).join('')}</g>`;
  };
  switch (outfit) {
    case 'bowtie': {
      const wing = (s: number): Shape => smooth([[s * 3, 5], [s * 15, -6], [s * 27, -8], [s * 29, 6], [s * 27, 20], [s * 15, 17]]);
      return [1, -1].map((s) => inked(put(wing(s)), a) + fill(put(oval(s * 19, 1, 6, 4)), b)).join('') + inked(put(oval(0, 6, 7, 8)), c);
    }
    case 'bandana': {
      const cloth = put([[-30, -2], [0, 5], [30, -2], [18, 18], [0, 36], [-18, 18]]);
      const dots = [[-14, 9], [2, 12], [16, 7], [-4, 23], [8, 22]].map(([x, y]) => fill(put(oval(x, y, 2.8, 2.8)), b)).join('');
      return inked(cloth, a) + dots + band(6);
    }
    case 'bell':
      return band(5.5) + inked(put(oval(0, 14, 10, 10)), b) + line(put([[-8, 13], [8, 13]]), 2.4) + fill(put(oval(0, 18, 2.4, 2.4)), INK);
    case 'scarf': {
      const end = put([[-26, 2], [-8, 5], [-10, 44], [-28, 42]]);
      const bars = [14, 28].map((y) => fill(put([[-26.5, y], [-9, y + 2], [-9.3, y + 8], [-27, y + 6]]), b)).join('');
      return inked(end, a) + bars + band(10, [-34, -12, 12, 34].map((x) => limb([[x - 3, -22], [x + 3, 16]], [3, 3], true)));
    }
    default: return '';
  }
}

/** What goes on the head: 0, 0 is between the eyes. */
function headwear(outfit: Outfit, at: Place, look: number): string {
  const [a, b, c] = OUTFIT_COLORS[outfit];
  const put = (s: Shape) => placed(s, at);
  switch (outfit) {
    case 'flowers':
      return [[-25, -29], [0, -36], [25, -29]].map(([x, y]) => {
        const leaves = [-1, 1].map((s) => inked(put(oval(x + s * 11, y + 5, 6, 3.5, s * 25)), c, 5)).join('');
        const petals = Array.from({ length: 5 }, (_, i) => oval(x + Math.sin(rad(i * 72)) * 6, y - Math.cos(rad(i * 72)) * 6, 5, 5));
        return leaves + petals.map((p) => outline(put(p), 6)).join('') + petals.map((p) => fill(put(p), a)).join('') + fill(put(oval(x, y, 3.8, 3.8)), b);
      }).join('');
    case 'beret':
      return line(put([[-7, -52], [-4, -61]]), 5.5) +
        inked(put(smooth([[-33, -31], [-37, -44], [-20, -54], [4, -54], [25, -43], [27, -31], [0, -27]])), a) +
        fill(put(oval(-14, -46, 11, 3.5, -10)), b) + line(put(arc([-32, -31], [-2, -24], [26, -31])), 5, c);
    case 'glasses': {
      const lens = [-17.5, 17.5].map((x) => put(oval(x + look, 0, 15, 14)));
      return lens.map((l) => `<path fill="${b}" fill-opacity=".14" stroke="${a}" stroke-width="4.4" d="${area(l)}"/>`).join('') +
        line(put(arc([-3 + look, -2], [look, -6], [3 + look, -2])), 4.4, a);
    }
    case 'crown':
      return inked(put([[-22, -28], [-25, -53], [-12, -43], [0, -59], [12, -43], [25, -53], [22, -28], [0, -25]]), a) +
        line(put(arc([-21, -31], [0, -28], [21, -31])), 4, c) + [-13, 0, 13].map((x) => fill(put(oval(x, -38, 2.8, 2.8)), b)).join('');
    default: return '';
  }
}

const picture = (w: number, h: number, inside: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${inside}</svg>`;

/** Draws one frame as an SVG (W×H), with an outfit on if given. */
export function drawCat(name: CatName, pose: Pose, frame = 0, outfit?: Outfit | null): string {
  const f = frame % FRAMES[pose];
  const cat = pose === 'sit' ? sitting(name)
    : pose === 'eat' ? eating(name, f)
    : pose === 'loaf' || pose === 'sleep' ? lying(name, f, pose === 'sleep')
    : standing(name, f, pose);
  const palette = PALETTES[name];
  // The bold line round the whole cat first, then the cat over it.
  let out = `<path fill="${INK}" stroke="${INK}" stroke-width="9" d="${cat.parts.map((p) => area(p.shape)).join('')}"/>`;
  const wears = outfit && OUTFIT_COLORS[outfit] ? outfit : null;
  // Lying down or eating, the neck is all behind the head: no ends to show.
  const low = pose === 'eat' || pose === 'loaf' || pose === 'sleep';
  const body = cat.parts.find((p) => p.kind === 'body')!;
  const firstEar = cat.parts.findIndex((p) => p.kind === 'ear');
  const look = pose === 'sit' || pose === 'sleep' ? 0 : pose === 'loaf' ? 3 : 5;
  cat.parts.forEach((part, i) => {
    if (wears && i === firstEar) out += neckwear(wears, cat.neck, body.shape, low ? 36 : 54);
    out += paint(part, palette, `p${i}`);
    if (wears && part.kind === 'head') out += headwear(wears, cat.head, look);
  });
  return picture(W, H, `<g transform="translate(${MIDDLE} ${FLOOR})" stroke-linejoin="round" stroke-linecap="round">${out}</g>`);
}

/** Toys from the cats' shop. */
export type ShopToy = 'yarn' | 'mouse' | 'fish' | 'box';
export const SHOP_TOYS: ShopToy[] = ['yarn', 'mouse', 'fish', 'box'];
export const TOY_W = 120;
export const TOY_H = 100;

const TOY_COLORS: Record<ShopToy, [string, string, string]> = {
  yarn: ['#e46a8a', '#f7a6bc', '#b9466a'],
  mouse: ['#b8b0c8', '#f4a7a8', '#8f86a3'],
  fish: ['#6fa8dc', '#f2c443', '#4a7fb3'],
  box: ['#d9a86c', '#b9864f', '#f0cf9e'],
};

/** Draws a toy as an SVG (TOY_W×TOY_H). */
export function drawToy(toy: ShopToy): string {
  const [a, b, c] = TOY_COLORS[toy];
  const w = 10;
  const drawn: Record<ShopToy, () => string> = {
    yarn: () => {
      const thread = smooth([[70, 82], [90, 92], [102, 80], [113, 88]], false);
      return line(thread, 11) + line(thread, 4.5, b) + inked(oval(52, 54, 37, 37), a, w) +
        [arc([24, 38], [46, 40], [62, 20]), arc([18, 56], [58, 58], [78, 30]), arc([26, 76], [70, 76], [86, 48])].map((s) => line(s, 4.5, c)).join('') +
        line(arc([58, 86], [44, 66], [46, 50]), 4.5, b);
    },
    mouse: () => {
      const string = smooth([[88, 74], [106, 70], [102, 48], [113, 38]], false);
      return line(string, 9) + line(string, 3.5, c) + inked(smooth([[6, 72], [26, 50], [56, 38], [84, 50], [94, 76], [84, 88], [30, 88]]), a, w) +
        inked(oval(42, 38, 14, 14), a, 8) + fill(oval(42, 39, 7, 7), b) + fill(oval(25, 64, 3.6, 4.4), INK) + inked(oval(9, 73, 4.5, 4.5), b, 6);
    },
    fish: () => inked([[76, 50], [110, 22], [104, 50], [110, 78]], c, w) + inked(smooth([[8, 52], [30, 28], [58, 26], [86, 50], [58, 76], [30, 76]]), a, w) +
      [46, 62].map((x) => line(arc([x, 34], [x + 9, 51], [x, 68]), 5, b)).join('') + fill(oval(26, 46, 4.5, 5), INK),
    box: () => inked([[20, 38], [7, 22], [38, 14], [48, 32]], b, w) + inked([[100, 38], [113, 22], [82, 14], [72, 32]], b, w) +
      inked([[16, 38], [104, 38], [100, 92], [20, 92]], a, w) + fill([[17, 38], [103, 38], [102.4, 47], [17.6, 47]], c) + inked(smooth([[46, 60], [74, 60], [74, 70], [46, 70]]), b, 5),
  };
  return picture(TOY_W, TOY_H, `<g stroke-linejoin="round" stroke-linecap="round">${drawn[toy]()}</g>`);
}
