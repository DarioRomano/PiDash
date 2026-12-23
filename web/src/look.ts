// The look of the dashboard: "full", the photo across the whole screen with
// the texts on top of it, or "framed", the photo hung on a wall that takes
// its colour from it, with everything else beside it (framed.css).

const SCREEN = { w: 1920, h: 1080 };
/** Room around everything when framed; a TV that cuts off its edges gets more. */
const MARGIN = 56;
/** The column to the right of the photo, and the gap between them. */
const COLUMN = 376;
const COLUMN_GAP = 52;
/** The strip under the photo, for the clock and the app row, and the gap above it. */
const STRIP = 156;
const STRIP_GAP = 36;
/** How wide a clock with hands is in the strip. */
const DIAL = 156;

const FULL_PITCH = 284;
const FRAMED_PITCH = 148;

export class Look {
  framed = false;
  private last: HTMLElement | null = null;

  constructor(private stage: HTMLElement) {}

  /** The width of a tile of the app row with its gap, in design pixels. */
  get tilePitch() {
    return this.framed ? FRAMED_PITCH : FULL_PITCH;
  }

  set(framed: boolean, safeArea: number) {
    this.framed = framed;
    this.stage.dataset.look = framed ? "framed" : "full";
    if (!framed) return;
    const margin = Math.max(MARGIN, Math.round(SCREEN.w * safeArea));
    // As large as fits beside the column and above the strip.
    const scale = Math.min(
      (SCREEN.w - 2 * margin - COLUMN - COLUMN_GAP) / SCREEN.w,
      (SCREEN.h - 2 * margin - STRIP - STRIP_GAP) / SCREEN.h,
    );
    const set = (name: string, value: string) => this.stage.style.setProperty(name, value);
    set("--margin", `${margin}px`);
    set("--photo-scale", scale.toFixed(4));
    set("--photo-h", `${Math.floor(SCREEN.h * scale)}px`);
    set("--column", `${COLUMN}px`);
    this.paintWall(this.last);
  }

  /** The app row and the photo's bar stand beside the clock, however wide it is just now. */
  makeRoom() {
    if (!this.framed) return;
    const width = document.getElementById("time")!.offsetWidth || DIAL;
    this.stage.style.setProperty("--beside-clock", `${width + 44}px`);
  }

  /**
   * Paints the wall in the colour of the photo on it: its strongest hue, dark
   * and muted. One look at a thumbnail of it per photo; nothing in between.
   */
  paintWall(shown: HTMLElement | null) {
    this.last = shown;
    if (!this.framed) return;
    const wall = shown instanceof HTMLImageElement || shown instanceof HTMLVideoElement ? wallOf(shown) : null;
    this.stage.style.setProperty("--wall-hue", String(wall?.hue ?? 262));
    this.stage.style.setProperty("--wall-chroma", String(wall?.chroma ?? 0.035));
  }
}

const THUMB = { w: 32, h: 18 };

function wallOf(picture: HTMLImageElement | HTMLVideoElement): Wall | null {
  const c = document.createElement("canvas");
  c.width = THUMB.w;
  c.height = THUMB.h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(picture, 0, 0, THUMB.w, THUMB.h);
    return wallFromPixels(ctx.getImageData(0, 0, THUMB.w, THUMB.h).data);
  } catch {
    return null; // a clip that has no picture yet
  }
}

/** A wall's colour as OKLCH has it: the hue in degrees, and how colourful it is. */
export interface Wall {
  hue: number;
  chroma: number;
}

const BINS = 24; // 15 degrees of hue each
const MOST = 0.055; // any more, and the wall outshines the photo

/** The hue most of the colour in a picture lies around, from its RGBA pixels. */
export function wallFromPixels(data: Uint8ClampedArray): Wall {
  const a = new Float64Array(BINS), b = new Float64Array(BINS), weight = new Float64Array(BINS);
  let pixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [la, lb] = oklab(data[i], data[i + 1], data[i + 2]);
    const chroma = Math.hypot(la, lb);
    pixels++;
    if (chroma < 0.015) continue; // grey has no hue to speak of
    const turn = (Math.atan2(lb, la) / (2 * Math.PI) + 1) % 1;
    const bin = Math.floor(turn * BINS) % BINS;
    a[bin] += la;
    b[bin] += lb;
    weight[bin] += chroma;
  }
  // A hue rarely keeps to one bin: each is weighed with its neighbours.
  const near = (xs: Float64Array, i: number) => xs[(i + BINS - 1) % BINS] + xs[i] + xs[(i + 1) % BINS];
  let best = 0;
  for (let i = 1; i < BINS; i++) if (near(weight, i) > near(weight, best)) best = i;
  const x = near(a, best), y = near(b, best);
  const strength = pixels ? near(weight, best) / pixels : 0;
  if (strength < 0.002) return { hue: 262, chroma: 0.006 }; // a black and white photo hangs on grey
  const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return { hue: Math.round(hue), chroma: Number(Math.min(MOST, 0.02 + strength * 0.9).toFixed(3)) };
}

/** The two colour axes of OKLab for an sRGB pixel. */
function oklab(r8: number, g8: number, b8: number): [number, number] {
  const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const r = lin(r8), g = lin(g8), b = lin(b8);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
