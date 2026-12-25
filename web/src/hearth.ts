// The household's Hearth (shopping lists and recipes on the NAS) on the TV:
// a page with the week's quests, who did what, and how the cats are doing;
// and the cats themselves, Haku and Milo, who wander across the dashboard
// now and then. Haku is chill and steals Milo's food; Milo zooms about.
// When the household finishes a quest, they parade across with the news.
import { drawCat, FRAMES, H, OUTFITS, W, type CatName, type Outfit, type Pose } from "./inkcats";
import { t } from "./i18n";
import { play } from "./sfx";
import type { Action } from "./types";
import type { HearthOccurrence } from "./agenda";

interface Quest { title: string; desc: string; progress: number; goal: number; done: boolean; pets: string[]; treat: string; perMember?: boolean }
interface Member { id: string; name: string; level: number; title: string; weekPoints: number; streak: number }
interface PetMood { name: string; mood: string; line: string; happiness: number; treats: number; fan?: string }
interface FeedItem { who: string; kind: string; label: string; points: number }
export interface HearthGame {
  household: string;
  members: Member[];
  quests: Quest[];
  pets: { haku: PetMood; milo: PetMood };
  feed: FeedItem[];
  questsDone: number;
  /** What each cat wears (bought in Hearth with paw points for healthy meal planning). */
  wardrobe?: Wardrobe | null;
  /** How last week went (Hearth 1.3 and later). */
  recap?: { week: string; dinners: number; everyday: number; cooked: number; bought: number; points: number; star?: string; starPoints?: number };
  /** The next two weeks of the household's calendar (newer Hearths only). */
  upcoming?: HearthOccurrence[];
}

export type Wardrobe = Partial<Record<CatName, { outfit?: string; toy?: string }>>;

/** The outfit a cat has on, if it is one these pictures know. */
function outfitOf(w: Wardrobe | null | undefined, name: CatName): Outfit | null {
  const o = w?.[name]?.outfit;
  return o && (OUTFITS as string[]).includes(o) ? (o as Outfit) : null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

// --- The cats' pictures ---------------------------------------------------------------

const frames = new Map<string, string>();
function frameUrl(name: CatName, pose: Pose, frame: number, outfit: Outfit | null = null): string {
  const key = `${name}-${pose}-${frame}-${outfit ?? ""}`;
  let url = frames.get(key);
  if (!url) {
    url = `data:image/svg+xml,${encodeURIComponent(drawCat(name, pose, frame, outfit))}`;
    frames.set(key, url);
  }
  return url;
}

const FRAME_MS: Record<Pose, number> = { walk: 150, run: 80, bongo: 140, eat: 320, sleep: 1400, sit: 0, loaf: 0 };

/** One cat as an animated sprite. */
class Sprite {
  readonly el = document.createElement("img");
  private timer = 0;
  private frame = 0;
  pose: Pose = "sit";
  /** What the cat wears, from the household's Hearth. */
  outfit: Outfit | null = null;

  constructor(readonly name: CatName, scale: number) {
    this.el.className = `tv-cat tv-cat-${name}`;
    this.el.width = W * scale;
    this.el.height = H * scale;
    this.el.alt = "";
    this.set("sit");
  }

  set(pose: Pose) {
    this.pose = pose;
    this.frame = 0;
    window.clearInterval(this.timer);
    this.el.src = frameUrl(this.name, pose, 0, this.outfit);
    if (FRAMES[pose] > 1) {
      this.timer = window.setInterval(() => {
        this.frame = (this.frame + 1) % FRAMES[pose];
        this.el.src = frameUrl(this.name, pose, this.frame, this.outfit);
      }, FRAME_MS[pose]);
    }
  }

  face(left: boolean) {
    this.el.style.scale = left ? "-1 1" : "1 1";
  }

  stop() {
    window.clearInterval(this.timer);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

// --- Where the cats may go -----------------------------------------------------------
//
// The cats never cover anything on the screen: the clock, the date, the
// weather, a notice, a page. They walk along the bottom edge where it is
// free, climb onto whatever is in the way and down the other side, and
// settle only on top of something or right next to it. When the view changes
// (Down on the remote, the app row, a page) they see to it at once: a cat
// whose perch is gone falls to whatever is below, and one that is suddenly in
// the way leaps to the nearest free spot. If something else appears where a
// cat is during a scene, the cats slip away until the next one.

const SCALE = 0.5; // the cats' pictures are 384 wide; on the TV they are half that
const PAD = 10; // room kept clear around every piece of information, px
const STEP = 16; // how finely spots along a surface are tried, px
const MAX_NEWS = 8; // pieces of news kept while nobody can see them
const JUMP = 0.9; // px per ms, up or down
const GRAVITY = 0.0045; // px per ms², for a cat that falls
const GIVE = 14; // how far a perch may shift before the cat on it minds, px

type Box = { l: number; t: number; r: number; b: number };
type Pt = { x: number; y: number }; // x: the sprite's left; y: where its feet are
const overlaps = (a: Box, b: Box) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
const grow = (a: Box, d: number): Box => ({ l: a.l - d, t: a.t - d, r: a.r + d, b: a.b + d });

/**
 * How much of the picture a cat takes up, over every pose and outfit and
 * facing either way: all of it, a crown at the top and a tail at the side.
 */
const shape = { left: 0, right: W * SCALE, top: 0, foot: H * SCALE };

/** Where a cat standing at p is drawn; with talk (a bubble's width), also its speech bubble. */
function catBox(p: Pt, talk = 0): Box {
  const box = { l: p.x + shape.left, r: p.x + shape.right, t: p.y - shape.foot + shape.top, b: p.y };
  if (!talk) return box;
  const mid = p.x + (W * SCALE) / 2; // the bubble is centred over the picture
  return { l: Math.min(box.l, mid - talk / 2), r: Math.max(box.r, mid + talk / 2), t: p.y - shape.foot - 64, b: box.b };
}

const measure = document.createElement("canvas").getContext("2d")!;

/**
 * Everything on screen that says something: the ink of each line of text
 * (not its line box, so a cat can sit right on top of the clock's digits),
 * pictures, icons and bars. The photo behind it all and the cats don't count.
 */
function infoOnScreen(gone?: Set<Element>): Box[] {
  const out: Box[] = [];
  const vw = window.innerWidth, vh = window.innerHeight;
  const onScreen = (r: DOMRect) => r.width >= 1 && r.height >= 1 && r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh;
  const range = document.createRange();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (n.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      const e = n as Element;
      if (e.matches("#backdrop, #dim, #cats, script, style, template")) return NodeFilter.FILTER_REJECT;
      if (gone?.has(e)) return NodeFilter.FILTER_REJECT;
      if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
        // An element that only passes its children on to the layout (the clock,
        // in two of the looks) is not visible itself, but they are.
        return getComputedStyle(e).display === "contents" ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      const text = (n.textContent ?? "").trim();
      const p = n.parentElement;
      if (!text || !p) continue;
      const css = getComputedStyle(p);
      // The shorthand is empty for a font of unusual width; that does not matter for its height.
      measure.font = css.font || `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      const m = measure.measureText(text);
      const asc = m.fontBoundingBoxAscent, all = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (!onScreen(r)) continue;
        const k = all > 0 ? r.height / all : 1;
        const t = r.top + Math.max(0, asc - m.actualBoundingBoxAscent) * k;
        const b = r.top + Math.min(all, asc + m.actualBoundingBoxDescent) * k;
        out.push({ l: r.left, t, r: r.right, b: Math.max(b, t + 1) });
      }
      continue;
    }
    const e = n as Element;
    if (e.matches("img, svg, canvas, video, progress, meter, input, button") && !e.parentElement?.closest("svg")) {
      const r = e.getBoundingClientRect();
      if (onScreen(r)) out.push({ l: r.left, t: r.top, r: r.right, b: r.bottom });
    }
  }
  // The app row and the photo's bar count as a whole, not icon by icon: a cat
  // may sit on top of the row, never in it.
  for (const bar of [document.querySelectorAll("#rail.open .tile"), document.querySelectorAll("#photo-bar.open")]) {
    const rs = [...bar].map((e) => e.getBoundingClientRect()).filter(onScreen);
    if (!rs.length) continue;
    // The selected tile stands out above the others; the row's own top has room for it.
    const top = Math.min(...rs.map((r) => r.top), bar[0].closest("#rail-strip")?.getBoundingClientRect().top ?? Infinity);
    out.push({ l: Math.min(...rs.map((r) => r.left)), t: top, r: Math.max(...rs.map((r) => r.right)), b: Math.max(...rs.map((r) => r.bottom)) });
  }
  return out;
}

/**
 * The same, as it will be once everything that is fading or sliding just now
 * has arrived: the cats make for where there will be room, not for where
 * there is some at this moment. The transitions are put to their ends, looked
 * at and put back in one go, so nothing of it is ever drawn.
 */
function infoToCome(): Box[] {
  const moved: { a: Animation; was: CSSNumberish }[] = [];
  const gone = new Set<Element>();
  try {
    const fading: Element[] = [];
    for (const a of document.getAnimations()) {
      const e = (a.effect as KeyframeEffect | null)?.target;
      const end = Number(a.effect?.getComputedTiming().endTime);
      if (!(a instanceof CSSTransition) || !e || a.currentTime === null || !(end <= 3000) || e.closest("#backdrop, #dim, #cats")) continue;
      moved.push({ a, was: a.currentTime });
      // Just short of the end: a transition that has ended would be over for good.
      a.currentTime = end - 0.01;
      if (a.transitionProperty === "opacity") fading.push(e);
    }
    for (const e of fading) if (Number(getComputedStyle(e).opacity) < 0.02) gone.add(e);
    return infoOnScreen(gone);
  } finally {
    for (const { a, was } of moved) a.currentTime = was;
  }
}

/**
 * The cats' map of the screen for one scene: every spot a cat fits without
 * covering anything (along the bottom edge, or on top of something), and
 * the ways between them: walking along, or a jump straight up or down
 * beside whatever is in the way.
 */
class Ground {
  readonly spots: (Pt & { floor: boolean; i: number })[] = [];
  private links: { to: number; cost: number; via?: Pt }[][] = [];
  readonly left: number;
  readonly right: number;

  constructor(private blocked: Box[], readonly floor: number, readonly width: number) {
    this.left = -shape.right - 30;
    this.right = width - shape.left + 30;
    const cw = shape.right - shape.left;
    const surfaces: { y: number; from: number; to: number; floor: boolean }[] = [{ y: floor, from: this.left, to: this.right, floor: true }];
    for (const b of blocked) surfaces.push({ y: b.t, from: b.l - shape.left - cw * 0.3, to: b.r - shape.left - cw * 0.7, floor: false });
    const runs: number[][] = [];
    for (const s of surfaces) {
      let run: number[] = [];
      for (let x = s.from; x <= s.to + 0.1; x += STEP) {
        const p = { x, y: s.y };
        if (s.y - shape.foot + shape.top >= 0 && this.free(catBox(p))) {
          run.push(this.spots.length);
          this.spots.push({ ...p, floor: s.floor, i: this.spots.length });
        } else if (run.length) {
          runs.push(run);
          run = [];
        }
      }
      if (run.length) runs.push(run);
    }
    this.links = this.spots.map(() => []);
    for (const run of runs)
      for (let k = 1; k < run.length; k++) this.link(run[k - 1], run[k], STEP);
    // Jumps start or end at the end of a stretch: next to whatever is in the way.
    const ends = new Set(runs.flatMap((r) => [r[0], r[r.length - 1]]));
    for (const a of ends)
      for (const b of this.spots) {
        const pa = this.spots[a];
        if (pa.y === b.y || Math.abs(pa.x - b.x) > cw * 1.6 || Math.abs(pa.y - b.y) > 520) continue;
        // Up: rise beside it, then step on. Down: step off, then drop.
        for (const via of [{ x: pa.x, y: b.y }, { x: b.x, y: pa.y }]) {
          if (this.clear(pa, via) && this.clear(via, b)) {
            const cost = Math.abs(pa.x - b.x) + Math.abs(pa.y - b.y) + 150;
            this.links[a].push({ to: b.i, cost, via });
            this.links[b.i].push({ to: a, cost, via });
            break;
          }
        }
      }
  }

  private link(a: number, b: number, cost: number) {
    this.links[a].push({ to: b, cost });
    this.links[b].push({ to: a, cost });
  }

  free(box: Box) {
    return !this.blocked.some((b) => overlaps(box, b));
  }

  /** Whether a cat can go straight from p to q without covering anything. */
  clear(p: Pt, q: Pt) {
    const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 8);
    for (let k = 0; k <= n; k++) if (!this.free(catBox({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n }))) return false;
    return true;
  }

  /** Whether a cat lying at p would cover nothing and stay on the screen. */
  fits(p: Pt) {
    const b = catBox(p);
    return b.l >= 0 && b.r <= this.width && b.t >= 0 && this.free(b);
  }

  /** The heights at which something would carry a cat at x: the floor, and the tops of things. */
  private carriers(x: number) {
    const cw = shape.right - shape.left;
    const tops = this.blocked.filter((b) => x >= b.l - shape.left - cw * 0.3 - GIVE && x <= b.r - shape.left - cw * 0.7 + GIVE).map((b) => b.t);
    return [this.floor, ...tops];
  }

  /** Where a cat lying at p still lies well, give or take a little; null if its perch is gone or taken. */
  foothold(p: Pt): Pt | null {
    const near = this.carriers(p.x).filter((y) => Math.abs(y - p.y) <= GIVE).sort((a, b) => Math.abs(a - p.y) - Math.abs(b - p.y));
    const y = near.find((y) => this.fits({ x: p.x, y }));
    return y === undefined ? null : { x: p.x, y };
  }

  /** Where a cat at p lands if it just drops; null if there is something in the way. */
  landing(p: Pt): Pt | null {
    const ys = this.carriers(p.x).filter((y) => y > p.y).sort((a, b) => a - b);
    const y = ys.find((y) => this.fits({ x: p.x, y }));
    return y !== undefined && this.clear(p, { x: p.x, y }) ? { x: p.x, y } : null;
  }

  /** The nearest spot to leap to that is not taken, the way there clear if possible. */
  refuge(p: Pt, taken: (q: Pt) => boolean): Pt | null {
    const far = (q: Pt) => Math.hypot(q.x - p.x, q.y - p.y);
    const spots = this.spots.filter((q) => this.fits(q) && !taken(q)).sort((a, b) => far(a) - far(b));
    const to = spots.slice(0, 40).find((q) => this.clear(p, q)) ?? spots[0];
    return to ? { x: to.x, y: to.y } : null;
  }

  /** The nearest spot to p, if p is on the map. */
  near(p: Pt) {
    let best: number | undefined, d = 24;
    for (const s of this.spots) {
      const e = Math.hypot(s.x - p.x, s.y - p.y);
      if (e < d) [best, d] = [s.i, e];
    }
    return best;
  }

  /** The way from one spot to another, as corners to walk through; null if there is none. */
  route(from: number, to: number): Pt[] | null {
    const dist = this.spots.map(() => Infinity), prev = this.spots.map(() => -1), via: (Pt | undefined)[] = [];
    const done = new Set<number>();
    dist[from] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < dist.length; i++) if (!done.has(i) && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0) return null;
      if (u === to) break;
      done.add(u);
      for (const l of this.links[u])
        if (dist[u] + l.cost < dist[l.to]) {
          dist[l.to] = dist[u] + l.cost;
          prev[l.to] = u;
          via[l.to] = l.via;
        }
    }
    const pts: Pt[] = [];
    for (let i = to; i !== from; i = prev[i]) {
      pts.unshift(this.spots[i]);
      if (via[i]) pts.unshift(via[i]!);
    }
    // Only the corners: drop the points along a straight stretch.
    return pts.filter((p, k) => {
      const a = k ? pts[k - 1] : this.spots[from], b = pts[k + 1];
      return !b || !((a.y === p.y && p.y === b.y) || (a.x === p.x && p.x === b.x));
    });
  }

  /** Spots where a cat may settle and say something: on top of things, or right beside them. */
  rests(kind: "on" | "beside" | "open", talk: number): Pt[] {
    return this.spots.filter((s) => {
      const box = catBox(s, talk);
      if (box.l < 0 || box.r > this.width || box.t < 0 || !this.free(box)) return false;
      if (kind === "on") return !s.floor;
      if (kind === "open") return s.floor;
      return !this.free(catBox({ x: s.x - 48, y: s.y })) || !this.free(catBox({ x: s.x + 48, y: s.y }));
    });
  }
}

/** Ends a scene in the middle: the view changed under the cats' feet. */
class Startled extends Error {}

/**
 * Haku and Milo on the dashboard. Every few minutes one of a few short
 * scenes plays; never while a page is open, an app runs, or at night.
 */
export class TVCats {
  private haku = new Sprite("haku", SCALE);
  private milo = new Sprite("milo", SCALE);
  private at = new Map<Sprite, Pt>();
  private banner = el("div", "tv-cat-banner");
  private playing = false;
  private enabled = false;
  private timer = 0;
  private guard = 0;
  // Staying on the screen: where each cat has settled, when one next moves,
  // and whether a cat is on its way somewhere (one thing at a time).
  private stay = false;
  private home = new Map<Sprite, Pt>();
  private nextWander = 0;
  private moving = false;
  private lounger = 0;
  // News that waits for its turn, and whether it is being told.
  private news: string[] = [];
  private telling = false;
  // How often the view has changed, and how often it had when what the cats
  // are doing began; whoever waits meanwhile is woken by a change.
  private changes = 0;
  private known = 0;
  private waiting = new Set<() => void>();

  /**
   * quiet says when no scene is to start; hidden when even cats that stay on
   * the screen are out of place there (a page, an app, the night).
   */
  constructor(private root: HTMLElement, private quiet: () => boolean, private hidden: () => boolean = quiet) {
    for (const s of [this.milo, this.haku]) {
      const box = el("div", "tv-cat-box");
      box.append(el("div", "tv-bubble"), s.el);
      root.append(box);
      this.place(s, { x: -1000, y: 0 }, "sit");
    }
    root.append(this.banner);
  }

  private box(s: Sprite) {
    return s.el.parentElement as HTMLDivElement;
  }

  /** Dresses the cats as the household has (an outfit shows from the next pose on). */
  setWardrobe(w: Wardrobe | null) {
    for (const s of [this.haku, this.milo]) {
      const o = outfitOf(w, s.name);
      if (o !== s.outfit) {
        s.outfit = o;
        s.set(s.pose);
      }
    }
  }

  setEnabled(on: boolean) {
    if (on === this.enabled) return;
    this.enabled = on;
    this.root.classList.toggle("on", on);
    window.clearTimeout(this.timer);
    if (on) this.schedule(60_000 + Math.random() * 60_000);
    this.setStay(this.stay, true);
  }

  /**
   * Keeps the cats on the dashboard all the time: each settles on top of or
   * beside something, moves on now and then, and gets out of the way when
   * something appears where it lies. The scenes still play now and then; the
   * cats wander off for them and come back after.
   */
  setStay(on: boolean, force = false) {
    if (on === this.stay && !force) return;
    this.stay = on;
    const live = this.live;
    this.root.classList.toggle("resident", live);
    window.clearInterval(this.lounger);
    if (live) {
      this.nextWander = Date.now() + 90_000;
      this.lounger = window.setInterval(() => void this.lounge(), 2500);
      void this.lounge();
    } else if (!this.playing) {
      this.offStage();
    }
  }

  /** Both cats off the screen, at once. */
  private offStage() {
    this.say(this.haku, "");
    this.say(this.milo, "");
    this.place(this.haku, { x: -1000, y: 0 }, "sit");
    this.place(this.milo, { x: -1000, y: 0 }, "sit");
    this.home.clear();
  }

  private onScreen(s: Sprite) {
    return (this.at.get(s)?.x ?? -1000) > -500;
  }

  /** Whether the cats are on the screen all the time. */
  private get live() {
    return this.stay && this.enabled;
  }

  private get startled() {
    return this.changes !== this.known;
  }

  /** Waits, unless the view changes first; returns whether it did not. */
  private async pause(ms: number): Promise<boolean> {
    if (this.startled) return false;
    await new Promise<void>((done) => {
      const wake = () => {
        window.clearTimeout(timer);
        this.waiting.delete(wake);
        done();
      };
      const timer = window.setTimeout(wake, ms);
      this.waiting.add(wake);
    });
    return !this.startled;
  }

  /** For scenes: waits, and ends the scene if the view changes. */
  private async wait(ms: number) {
    if (!(await this.pause(ms))) throw new Startled();
  }

  /**
   * The view has changed: whatever the cats are doing stops, and each sees to
   * it that it has a place in the new one.
   */
  async viewChanged() {
    if (!this.enabled) return;
    this.changes++;
    for (const wake of [...this.waiting]) wake();
    if (this.playing) return; // the scene ends, and looks after the cats itself
    while (this.moving) await sleep(15);
    await this.lounge();
  }

  /** Both cats fade away where they are. */
  private async slipAway() {
    const boxes = [this.haku, this.milo].filter((s) => this.onScreen(s)).map((s) => this.box(s));
    if (boxes.length) {
      for (const b of boxes) b.classList.add("away");
      await sleep(400);
    }
    this.offStage();
    for (const b of boxes) b.classList.remove("away");
  }

  /**
   * Cats whose place has gone, or is taken by something else now, find
   * another: down to whatever is below, or with a leap to the nearest free
   * spot. Returns whether there was any such cat.
   */
  private async regain(g: Ground) {
    const moves: Promise<void>[] = [];
    for (const s of [this.haku, this.milo]) {
      const home = this.home.get(s);
      if (!home || !this.onScreen(s)) continue;
      const still = g.foothold(home);
      if (still) {
        // The clock's digits are not all equally high: the cat goes along.
        if (still.y !== home.y) this.moveBox(s, still, 200, "ease");
        this.home.set(s, still);
        continue;
      }
      const other = this.home.get(s === this.haku ? this.milo : this.haku);
      const taken = (p: Pt) => !!other && overlaps(catBox(p), catBox(other));
      const below = g.landing(home);
      const fall = !!below && !taken(below);
      const to = fall ? below : g.refuge(home, taken);
      if (to) this.home.set(s, to);
      else this.home.delete(s);
      moves.push(this.dodge(g, s, to, fall));
    }
    await Promise.all(moves);
    return moves.length > 0;
  }

  /** One cat falls or leaps to a new place; with none to go to, it fades away. */
  private async dodge(g: Ground, s: Sprite, to: Pt | null, fall: boolean) {
    this.say(s, "");
    if (!to) {
      const box = this.box(s);
      box.classList.add("away");
      await sleep(400);
      this.place(s, { x: -1000, y: 0 }, "sit");
      box.classList.remove("away");
      return;
    }
    const from = this.at.get(s)!;
    const far = Math.hypot(to.x - from.x, to.y - from.y);
    const ms = fall ? Math.sqrt((2 * far) / GRAVITY) : 260 + far * 0.45;
    if (Math.abs(to.x - from.x) > 1) s.face(to.x < from.x);
    s.set("run");
    if (!fall) {
      // Not in a straight line, but in an arc.
      const up = -Math.min(110, far * 0.25);
      s.el.animate([{ translate: "0 0", easing: "ease-out" }, { translate: `0 ${up}px`, easing: "ease-in" }, { translate: "0 0" }], ms);
    }
    this.moveBox(s, to, ms, fall ? "cubic-bezier(.33,0,.67,.33)" : "linear"); // the curve is that of a free fall
    await this.arrived(s, ms);
    if (this.startled) {
      this.home.set(s, this.at.get(s)!);
      return;
    }
    // Landed: down in the knees, up again, and a look around.
    s.set("sit");
    s.el.animate([{ transform: "none" }, { transform: "scale(1.1, 0.82)" }, { transform: "scale(0.97, 1.04)" }, { transform: "none" }], { duration: 320, easing: "ease-out" });
    const line = "mrrp?!";
    const bubble = catBox(to, this.talk(line));
    if (bubble.l >= 0 && bubble.r <= g.width && bubble.t >= 0 && g.free(bubble)) {
      this.say(s, line);
      await this.pause(1500);
      this.say(s, "");
    }
  }

  /** One look at how the resident cats are doing; does at most one thing. */
  private async lounge() {
    if (!this.live || this.playing || this.moving) return;
    this.moving = true;
    this.known = this.changes;
    try {
      if (this.hidden()) {
        // Night, a page or an app: they slip away, and come back after.
        if (this.onScreen(this.haku) || this.onScreen(this.milo)) await this.slipAway();
        return;
      }
      const g = this.ground();
      if (await this.regain(g)) {
        // They stay awhile where they have ended up.
        this.nextWander = Math.max(this.nextWander, Date.now() + 20_000);
        return;
      }
      for (const s of [this.haku, this.milo])
        if (!this.home.has(s) || !this.onScreen(s)) return await this.settle(g, s, true);
      if (Date.now() < this.nextWander) return;
      this.nextWander = Date.now() + 60_000 + Math.random() * 150_000;
      const s = pick([this.haku, this.milo])!;
      if (Math.random() < 0.4) {
        // Just a stretch and a new way of lying.
        s.set("sit");
        if (await this.pause(1500)) s.set(pick(s === this.haku ? ["loaf", "sleep"] : ["loaf", "sleep", "sit"] as Pose[])!);
      } else {
        await this.settle(g, s, false);
      }
    } finally {
      this.moving = false;
    }
  }

  /** A cat finds somewhere new to lie, on top of or beside something, away from the other. */
  private async settle(g: Ground, s: Sprite, entering: boolean) {
    const other = this.home.get(s === this.haku ? this.milo : this.haku);
    const W = shape.right - shape.left;
    const apart = (p: Pt) => !other || p.y !== other.y || Math.abs(p.x - other.x) > W + 20;
    const here = this.home.get(s);
    const fresh = (p: Pt) => !here || p.x !== here.x || p.y !== here.y;
    const talk = this.talk("prrt.", "*slow blink*");
    let spots = [...g.rests("on", talk), ...g.rests("beside", talk)].filter((p) => apart(p) && fresh(p));
    if (!spots.length) spots = g.rests("open", talk).filter((p) => apart(p) && fresh(p));
    const spot = pick(spots);
    if (!spot) {
      // Nowhere to lie without covering something: away until there is.
      if (this.onScreen(s)) await this.leave(g, s, "walk", 0.16);
      this.home.delete(s);
      return;
    }
    const haku = s === this.haku;
    if (entering) this.enter(g, s, spot, "walk");
    await this.travel(g, s, spot, "walk", haku ? 0.12 : 0.16);
    // Stopped on the way by a change of the view: it goes on from there.
    this.home.set(s, this.startled ? this.at.get(s)! : spot);
    if (this.startled) return;
    s.set(pick(haku ? ["loaf", "sleep", "sleep"] : ["sit", "loaf", "sleep"] as Pose[])!);
    if (Math.random() < 0.3) {
      this.say(s, pick(["prrt.", "*slow blink*"])!);
      window.setTimeout(() => { if (!this.playing) this.say(s, ""); }, 3000);
    }
  }

  /** Before a scene: the resident cats wander off, so it can start as it always does. */
  private async sendOff(g: Ground) {
    while (this.moving) await sleep(100);
    const out = [this.haku, this.milo].filter((s) => this.onScreen(s));
    this.say(this.haku, "");
    this.say(this.milo, "");
    await Promise.all(out.map((s) => this.leave(g, s, "walk", 0.2)));
    if (this.startled) throw new Startled();
    this.home.clear();
  }

  private schedule(ms: number) {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.scene(), ms);
  }

  private say(s: Sprite, text: string) {
    const b = this.box(s).querySelector(".tv-bubble") as HTMLElement;
    b.textContent = text;
    b.classList.toggle("shown", !!text);
  }

  /** How wide a speech bubble gets for the widest of these lines, px. */
  private talk(...lines: string[]) {
    const b = this.box(this.haku).querySelector(".tv-bubble") as HTMLElement;
    const was = b.textContent;
    let w = 0;
    for (const line of lines) {
      b.textContent = line;
      w = Math.max(w, b.offsetWidth);
    }
    b.textContent = was;
    return w + 16;
  }

  private moveBox(s: Sprite, p: Pt, ms: number, easing: string) {
    const box = this.box(s);
    box.style.transition = ms ? `transform ${ms}ms ${easing}, opacity 0.4s` : "opacity 0.4s";
    box.style.transform = `translate(${p.x}px, ${p.y - shape.foot}px)`;
    this.at.set(s, p);
  }

  private place(s: Sprite, p: Pt, pose: Pose) {
    this.moveBox(s, p, 0, "linear");
    // Have the browser take the new place now: otherwise a move right after
    // would animate from wherever the cat was before, straight across the screen.
    void getComputedStyle(this.box(s)).transform;
    s.set(pose);
  }

  /** Walks or runs a cat through the corners of a route; up and down are quick hops. */
  private async go(s: Sprite, route: Pt[], pose: Pose, speed: number) {
    for (const p of route) {
      if (this.startled) return;
      const from = this.at.get(s)!;
      if (p.x === from.x && p.y === from.y) continue;
      const up = p.y < from.y;
      if (p.x !== from.x) s.face(p.x < from.x);
      if (s.pose !== (p.y !== from.y ? "run" : pose)) s.set(p.y !== from.y ? "run" : pose);
      const ms = p.y !== from.y ? Math.abs(p.y - from.y) / JUMP + 120 : Math.abs(p.x - from.x) / speed;
      this.moveBox(s, p, ms, p.y === from.y ? "linear" : up ? "cubic-bezier(.2,.8,.4,1)" : "cubic-bezier(.6,0,.8,.4)");
      await this.arrived(s, ms);
    }
  }

  /**
   * Waits until a cat has really got where it was sent: the browser's
   * animation can run behind the clock, and starting the next stretch early
   * would cut the corner, across whatever the route went round.
   */
  private async arrived(s: Sprite, ms: number) {
    const box = this.box(s);
    const p = this.at.get(s)!;
    const want = { x: p.x, y: p.y - shape.foot };
    if (!(await this.pause(ms))) return this.freeze(s);
    for (let waited = 0; waited < 800; waited += 30) {
      const m = new DOMMatrixReadOnly(getComputedStyle(box).transform);
      if (Math.abs(m.e - want.x) < 1 && Math.abs(m.f - want.y) < 1) return;
      if (!(await this.pause(30))) return this.freeze(s);
    }
  }

  /** Stops a cat on its way, right where it is now. */
  private freeze(s: Sprite) {
    const m = new DOMMatrixReadOnly(getComputedStyle(this.box(s)).transform);
    this.place(s, { x: m.e, y: m.f + shape.foot }, "sit");
  }

  /** The screen as it is now, for one scene. */
  private ground(extra: Box[] = []) {
    const safe = parseFloat(getComputedStyle(this.root).getPropertyValue("--safe")) || 0;
    const blocked = [...infoToCome(), ...extra].map((b) => grow(b, PAD));
    return new Ground(blocked, window.innerHeight - safe - 18, window.innerWidth);
  }

  /**
   * Takes a cat from where it is to a spot by a route that covers nothing.
   * With no such route it fades out and back in there instead.
   */
  private async travel(g: Ground, s: Sprite, to: Pt, pose: Pose, speed: number) {
    if (this.startled) return;
    const a = g.near(this.at.get(s)!), b = g.near(to);
    const route = a !== undefined && b !== undefined ? g.route(a, b) : null;
    if (route) return this.go(s, route, pose, speed);
    const box = this.box(s);
    box.classList.add("away");
    if (await this.pause(400)) this.place(s, to, pose);
    box.classList.remove("away");
    await sleep(400);
  }

  /** In from one side, or the other if that way is blocked. */
  private enter(g: Ground, s: Sprite, to: Pt, pose: Pose) {
    const sides = [{ x: g.left, y: g.floor }, { x: g.right, y: g.floor }];
    sides.sort((a, b) => Math.abs(a.x - to.x) - Math.abs(b.x - to.x));
    const reach = (p: Pt) => {
      const a = g.near(p), b = g.near(to);
      return a !== undefined && b !== undefined && g.route(a, b) !== null;
    };
    this.place(s, sides.find(reach) ?? to, pose);
  }

  /** Off the nearer side it can reach. */
  private leave(g: Ground, s: Sprite, pose: Pose, speed: number) {
    const here = this.at.get(s)!;
    const sides = [{ x: g.left, y: g.floor }, { x: g.right, y: g.floor }].sort((a, b) => Math.abs(a.x - here.x) - Math.abs(b.x - here.x));
    const a = g.near(here);
    const side = sides.find((p) => a !== undefined && g.route(a, g.near(p)!) !== null) ?? sides[0];
    return this.travel(g, s, side, pose, speed);
  }

  /** While a scene plays: if something new shows up where a cat is, the cats slip away. */
  private watch(on: boolean) {
    window.clearInterval(this.guard);
    this.root.classList.remove("shy");
    if (!on) return;
    this.guard = window.setInterval(() => {
      const info = infoOnScreen();
      const covered = [this.haku, this.milo].some((s) => {
        const r = s.el.getBoundingClientRect();
        const b = this.box(s).querySelector(".tv-bubble.shown")?.getBoundingClientRect();
        const mine = [catBox({ x: r.left, y: r.top + shape.foot }), ...(b ? [{ l: b.left, t: b.top, r: b.right, b: b.bottom }] : [])];
        return mine.some((m) => info.some((i) => overlaps(m, i)));
      });
      if (covered) this.root.classList.add("shy");
    }, 500);
  }

  private start() {
    this.playing = true;
    this.known = this.changes;
    this.root.classList.add("playing");
    this.watch(true);
  }

  private async end() {
    this.say(this.haku, "");
    this.say(this.milo, "");
    if (this.startled) {
      this.watch(false);
      await sleep(50); // both have stopped by then
      this.known = this.changes;
      const here = [this.haku, this.milo].filter((s) => this.onScreen(s));
      for (const s of here) this.home.set(s, this.at.get(s)!);
      if (this.live && !this.hidden()) {
        // The scene is off; they stay, and find their places from where they are.
        this.playing = false;
        this.root.classList.remove("playing");
        void this.lounge();
        return;
      }
      if (!this.hidden()) {
        // They get back on their feet and run off.
        const g = this.ground();
        await this.regain(g);
        await Promise.all(here.filter((s) => this.onScreen(s)).map((s) => this.leave(g, s, "run", 0.5)));
      }
      if (this.startled || this.hidden()) await this.slipAway();
      this.home.clear();
    }
    this.place(this.haku, { x: -1000, y: 0 }, "sit");
    this.place(this.milo, { x: -1000, y: 0 }, "sit");
    this.watch(false);
    this.playing = false;
    this.root.classList.remove("playing");
  }

  private async scene(kind?: string) {
    if (!this.enabled) return;
    if (this.playing || (this.quiet() && !kind)) return this.schedule(60_000);
    this.start();
    const W3 = shape.right - shape.left;
    // Scenes that need room somewhere and find none become a quick zoom past.
    let roomy = true;
    try {
      const g = this.ground();
      await this.sendOff(g);
      kind ??= pick(["zoom", "stroll", "chase", "theft", "climb", "cuddle"]);
      this.root.dataset.scene = kind;
      switch (kind) {
        case "zoom":
          roomy = false;
          break;
        case "chase": {
          const [a, b] = pick([[g.left, g.right], [g.right, g.left]]);
          this.place(this.haku, { x: a, y: g.floor }, "run");
          this.place(this.milo, { x: a, y: g.floor }, "run");
          const haku = this.travel(g, this.haku, { x: b, y: g.floor }, "run", 0.55);
          await this.wait(700);
          await this.travel(g, this.milo, { x: b, y: g.floor }, "run", 0.6);
          await haku;
          break;
        }
        case "stroll": {
          // Haku finds something to lie on, or next to, and has a nap.
          const lines = ["…", "*slow blink*", "prrt."];
          const w = this.talk(...lines);
          const near = [...g.rests("on", w), ...g.rests("beside", w)];
          const spot = pick(near.length ? near : g.rests("open", w)) as Pt | undefined;
          if (!spot) {
            roomy = false;
            break;
          }
          this.enter(g, this.haku, spot, "walk");
          await this.travel(g, this.haku, spot, "walk", 0.12);
          this.haku.set("loaf");
          this.say(this.haku, pick(lines));
          await this.wait(5000);
          this.say(this.haku, "");
          this.haku.set("sleep");
          await this.wait(14_000);
          this.haku.set("sit");
          await this.wait(1200);
          await this.leave(g, this.haku, "walk", 0.12);
          break;
        }
        case "climb": {
          // Milo gets up onto the clock, or the weather, to see everything.
          const lines = [t("up here!"), "mrrp?"];
          const spot = pick(g.rests("on", this.talk(...lines)));
          if (!spot) {
            roomy = false;
            break;
          }
          this.enter(g, this.milo, spot, "run");
          await this.travel(g, this.milo, spot, "run", 0.5);
          this.milo.set("sit");
          this.say(this.milo, pick(lines));
          await this.wait(4000);
          this.say(this.milo, "");
          this.milo.set("sleep");
          await this.wait(12_000);
          await this.leave(g, this.milo, "run", 0.5);
          break;
        }
        case "cuddle": {
          // Haku settles beside something; Milo comes and curls up next to him.
          const w = this.talk("♥");
          const pairs = g.rests("beside", w).concat(g.rests("on", w)).flatMap((h) =>
            [h.x - W3 + 24, h.x + W3 - 24].map((x) => ({ h, m: { x, y: h.y } })).filter(({ m }) => {
              const box = catBox(m);
              return box.l >= 0 && box.r <= g.width && g.free(box);
            }),
          );
          const pair = pick(pairs);
          if (!pair) {
            roomy = false;
            break;
          }
          this.enter(g, this.haku, pair.h, "walk");
          await this.travel(g, this.haku, pair.h, "walk", 0.12);
          this.haku.set("loaf");
          this.enter(g, this.milo, pair.m, "run");
          await this.travel(g, this.milo, pair.m, "run", 0.5);
          this.milo.face(pair.m.x > pair.h.x);
          this.milo.set("sleep");
          this.say(this.milo, "♥");
          await this.wait(3000);
          this.say(this.milo, "");
          this.haku.set("sleep");
          await this.wait(16_000);
          this.haku.set("sit");
          this.milo.set("sit");
          await this.wait(1000);
          await Promise.all([this.leave(g, this.milo, "run", 0.5), this.leave(g, this.haku, "walk", 0.12)]);
          break;
        }
        case "theft": {
          // Milo's bowl, somewhere free on the floor; Haku gets there first,
          // and Milo comes up on whichever side has room.
          const mine = this.talk(t("hey! that's mine!"));
          const spots = g.rests("open", this.talk(t("nom."))).flatMap((h) =>
            [h.x + W3 + 30, h.x - W3 - 30].map((x) => ({ h, m: { x, y: h.y } })).filter(({ m }) => {
              const mb = catBox(m, mine);
              return mb.l >= 0 && mb.r <= g.width && g.free(mb);
            }),
          );
          const spot = pick(spots);
          if (!spot) {
            roomy = false;
            break;
          }
          const { h, m } = spot;
          this.enter(g, this.haku, h, "walk");
          await this.travel(g, this.haku, h, "walk", 0.12);
          this.haku.set("eat");
          this.say(this.haku, t("nom."));
          await this.wait(5000);
          this.enter(g, this.milo, m, "run");
          await this.travel(g, this.milo, m, "run", 0.8);
          this.milo.set("sit");
          this.milo.face(m.x > h.x);
          this.say(this.milo, t("hey! that's mine!"));
          await this.wait(4000);
          this.say(this.milo, "");
          this.say(this.haku, "");
          await Promise.all([this.leave(g, this.haku, "run", 0.4), this.leave(g, this.milo, "run", 0.45)]);
          break;
        }
      }
      if (!roomy) {
        const [a, b] = pick([[g.left, g.right], [g.right, g.left]]);
        this.place(this.milo, { x: a, y: g.floor }, "run");
        await this.travel(g, this.milo, { x: b, y: g.floor }, "run", 0.66);
      }
    } catch (e) {
      if (!(e instanceof Startled)) throw e;
    } finally {
      await this.end();
      // Cats that stay on the screen anyway play a little less often.
      this.schedule(this.stay ? 480_000 + Math.random() * 480_000 : 180_000 + Math.random() * 180_000);
    }
  }

  /**
   * Both cats parade across with news, e.g. a quest the household finished.
   * It waits until nothing is open, so neither the news nor the cats cover a
   * page, until somebody can see it, and until the news before it is told.
   */
  async celebrate(text: string) {
    if (!this.enabled) return;
    this.news.push(text);
    if (this.news.length > MAX_NEWS) this.news.shift();
    if (this.telling) return;
    this.telling = true;
    try {
      while (this.news.length) {
        if (!this.enabled) this.news = [];
        else if (this.quiet() || this.playing) await sleep(2000);
        else await this.parade(this.news.shift()!);
      }
    } finally {
      this.telling = false;
    }
  }

  private async parade(text: string) {
    this.start();
    try {
      this.banner.textContent = text;
      // The news goes where it covers nothing: low in the middle, or higher up.
      const info = infoOnScreen().map((b) => grow(b, PAD));
      const bw = this.banner.offsetWidth, bh = this.banner.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
      const tops = [vh - 190 - bh, vh * 0.45, vh * 0.2, vh * 0.6];
      const top = tops.find((y) => !info.some((b) => overlaps(b, { l: (vw - bw) / 2, r: (vw + bw) / 2, t: y, b: y + bh }))) ?? tops[0];
      this.banner.style.top = `${top}px`;
      this.banner.classList.add("shown");
      const g = this.ground([{ l: (vw - bw) / 2, r: (vw + bw) / 2, t: top, b: top + bh }]);
      await this.sendOff(g);
      this.place(this.milo, { x: g.left, y: g.floor }, "run");
      this.place(this.haku, { x: g.left, y: g.floor }, "run");
      const milo = this.travel(g, this.milo, { x: g.right, y: g.floor }, "run", 0.4);
      await this.wait(600);
      const haku = this.travel(g, this.haku, { x: g.right, y: g.floor }, "run", 0.38);
      this.say(this.milo, "♥ ♥ ♥");
      await Promise.all([milo, haku]);
    } catch (e) {
      if (!(e instanceof Startled)) throw e;
    } finally {
      this.banner.classList.remove("shown");
      // Cut short: the news is told again, from the start.
      if (this.startled) this.news.unshift(text);
      await this.end();
    }
  }

  /** Milo hops by to say well done (a right answer in the quiz), wherever there is room. */
  async cheer(text: string) {
    if (!this.enabled || this.playing) return;
    this.start();
    try {
      const g = this.ground();
      await this.sendOff(g);
      const mid = window.innerWidth / 2;
      const w = this.talk(text);
      const spot = g.rests("open", w).concat(g.rests("on", w)).sort((a, b) => Math.abs(a.x - mid) - Math.abs(b.x - mid))[0];
      if (!spot) return;
      this.enter(g, this.milo, spot, "run");
      await this.travel(g, this.milo, spot, "run", 1.2);
      this.milo.set("sit");
      this.say(this.milo, text);
      await this.wait(2200);
      this.say(this.milo, "");
      await this.leave(g, this.milo, "run", 1.2);
    } catch (e) {
      if (!(e instanceof Startled)) throw e;
    } finally {
      await this.end();
    }
  }

  /** For the tests: plays one scene now. */
  play(kind: string) {
    return this.scene(kind);
  }
}

// --- The page -------------------------------------------------------------------------

const REFRESH_MS = 30_000;

export class HearthPage {
  private opened = false;
  private last: HearthGame | null = null;
  private timer = 0;
  private known: Set<string> | null = null;

  constructor(
    private root: HTMLElement,
    private onToggle: (open: boolean) => void,
    /** What the tile says has changed: the app row is to be drawn anew. */
    private onChange: () => void,
    /** A quest was just finished, while PiDash was watching. */
    private onQuestDone: (q: Quest) => void,
    /** What the cats wear, each time Hearth is asked. */
    private onWardrobe: (w: Wardrobe | null) => void = () => {},
    /** The household's calendar, each time Hearth is asked. */
    private onUpcoming: (u: HearthOccurrence[]) => void = () => {},
  ) {
    root.addEventListener("click", (e) => {
      e.stopPropagation();
      this.close();
    });
  }

  get isOpen() {
    return this.opened;
  }

  /** The tile's line: how the week's quests are going. */
  get sub(): string | undefined {
    const g = this.last;
    if (!g) return undefined;
    const done = g.quests.filter((q) => q.done).length;
    return t("{n} of {all} quests done", { n: done, all: g.quests.length });
  }

  /** Asks Hearth again (through the Pi); returns whether it answered. */
  async look(): Promise<boolean> {
    try {
      const res = await fetch("/api/hearth", { cache: "no-store" });
      if (!res.ok) {
        if (this.opened) this.problem((await res.text()).trim());
        return false;
      }
      const before = this.sub;
      const g = (await res.json()) as HearthGame;
      // Quests finished since the last look are news.
      const done = new Set(g.quests.filter((q) => q.done).map((q) => q.title));
      if (this.known) for (const q of g.quests) if (q.done && !this.known.has(q.title)) this.onQuestDone(q);
      this.known = done;
      this.last = g;
      this.onWardrobe(g.wardrobe ?? null);
      this.onUpcoming(g.upcoming ?? []);
      if (this.sub !== before) this.onChange();
      return true;
    } catch {
      if (this.opened) this.problem(t("The Pi did not answer."));
      return false;
    }
  }

  open() {
    if (this.opened) return;
    this.opened = true;
    this.root.classList.add("open");
    this.root.setAttribute("aria-hidden", "false");
    this.onToggle(true);
    if (this.last) this.render(this.last);
    else this.root.replaceChildren(el("h2", "", "Haku & Milo"), el("p", "grid-note", t("Loading…")));
    void this.refresh();
  }

  close() {
    if (!this.opened) return;
    this.opened = false;
    window.clearTimeout(this.timer);
    this.root.classList.remove("open");
    this.root.setAttribute("aria-hidden", "true");
    this.onToggle(false);
  }

  handle(action: Action): boolean {
    if (!this.opened) return false;
    if (action === "back" || action === "home" || action === "select") {
      play("back");
      this.close();
    } else play("edge");
    return true;
  }

  private async refresh() {
    window.clearTimeout(this.timer);
    if (!this.opened) return;
    if ((await this.look()) && this.opened && this.last) this.render(this.last);
    if (this.opened) this.timer = window.setTimeout(() => void this.refresh(), REFRESH_MS);
  }

  private problem(text: string) {
    this.root.replaceChildren(el("h2", "", "Haku & Milo"), el("p", "grid-note", text));
  }

  private render(g: HearthGame) {
    const page = el("div", "hh-page");
    const head = el("div", "hh-head");
    head.append(el("h2", "", "Haku & Milo"), el("span", "hh-house", g.household));
    page.append(head);

    const pets = el("div", "hh-pets");
    for (const name of ["haku", "milo"] as CatName[]) {
      const p = g.pets[name];
      const card = el("div", "hh-pet");
      const img = document.createElement("img");
      img.className = "hh-portrait";
      img.width = W * SCALE;
      img.height = H * SCALE;
      img.alt = "";
      img.src = frameUrl(name, p.mood === "asleep" ? "sleep" : name === "haku" ? "loaf" : "sit", 0, outfitOf(g.wardrobe, name));
      const text = el("div", "hh-pet-text");
      const bar = el("div", "hh-bar");
      const fill = el("span", "");
      fill.style.width = `${p.happiness}%`;
      bar.append(fill);
      text.append(el("div", "hh-name", p.name), el("p", "hh-line", p.line), bar,
        el("div", "hh-small", t("{n} treats so far", { n: p.treats }) + (p.fan ? " · " + t("favourite: {name}", { name: p.fan }) : "")));
      card.append(img, text);
      pets.append(card);
    }
    page.append(pets);

    const cols = el("div", "hh-cols");
    // More than three quests stand in two columns.
    const quests = el("div", "hh-quests" + (g.quests.length > 3 ? " many" : ""));
    quests.append(el("h3", "", t("This week's quests")));
    for (const q of g.quests) {
      const row = el("div", "hh-quest" + (q.done ? " done" : ""));
      const bar = el("div", "hh-bar");
      const fill = el("span", "");
      fill.style.width = `${(100 * q.progress) / Math.max(1, q.goal)}%`;
      bar.append(fill);
      const who = q.pets.map((p) => (p === "haku" ? "Haku" : "Milo")).join(" & ");
      row.append(el("div", "hh-qtitle", q.title), el("div", "hh-small", q.desc), bar,
        el("div", "hh-small", (q.done ? t("Done!") : t("{n} of {all}.", { n: q.progress, all: q.goal })) + " " + t("Treat for {who}: {treat}", { who, treat: q.treat })));
      quests.append(row);
    }
    const people = el("div", "hh-people");
    people.append(el("h3", "", t("This week")));
    const top = Math.max(1, ...g.members.map((m) => m.weekPoints));
    for (const m of g.members) {
      const row = el("div", "hh-person");
      const bar = el("div", "hh-bar hh-bar-thin");
      const fill = el("span", "");
      fill.style.width = `${(100 * m.weekPoints) / top}%`;
      bar.append(fill);
      const name = el("div", "hh-pname");
      name.append(el("strong", "", m.name), el("span", "hh-small", ` ${t("level {n}", { n: m.level })}, ${m.title}`));
      row.append(name, el("div", "hh-points", String(m.weekPoints)), bar);
      people.append(row);
    }
    const lately = el("div", "hh-lately");
    for (const f of g.feed.slice(0, 3)) lately.append(el("div", "hh-small", `${f.who}: ${f.label || f.kind}${f.points ? ` (+${f.points})` : ""}`));
    people.append(el("h3", "hh-lately-title", t("Lately")), lately);
    if (g.recap) {
      const r = g.recap;
      people.append(el("h3", "hh-lately-title hh-recap", t("Last week")));
      people.append(el("div", "hh-small hh-recap", t("{dinners} dinners planned ({everyday} everyday), {cooked} cooked, {bought} things bought.",
        { dinners: r.dinners, everyday: r.everyday, cooked: r.cooked, bought: r.bought })));
      if (r.star) people.append(el("div", "hh-small hh-recap", t("{name} was the star with {points} points.", { name: r.star, points: r.starPoints ?? 0 })));
    }
    cols.append(quests, people);
    page.append(cols);
    page.append(el("p", "hh-note", t("Right answers in the photo quiz count towards the quests.")));
    this.root.replaceChildren(page);
    this.fit(cols, quests, people, lately);
  }

  /** What does not fit on the screen is left out, and counted, rather than cut off. */
  private fit(cols: HTMLElement, quests: HTMLElement, people: HTMLElement, lately: HTMLElement) {
    const tooTall = (column: HTMLElement) => column.lastElementChild!.getBoundingClientRect().bottom > cols.getBoundingClientRect().bottom + 1;
    const shorten = (column: HTMLElement, rows: string) => {
      let more: HTMLElement | null = null;
      let hidden = 0;
      while (tooTall(column)) {
        const all = column.querySelectorAll(rows);
        if (all.length <= 1) return;
        all[all.length - 1].remove();
        hidden++;
        more ??= column.appendChild(el("div", "hh-small hh-more"));
        more.textContent = t("and {n} more", { n: hidden });
      }
    };
    // Finished quests make room first.
    if (tooTall(quests)) for (const q of quests.querySelectorAll(".hh-quest.done")) quests.append(q);
    shorten(quests, ".hh-quest");
    if (tooTall(people)) {
      people.querySelector(".hh-lately-title")?.remove();
      lately.remove();
    }
    if (tooTall(people)) for (const e of people.querySelectorAll(".hh-recap")) e.remove();
    shorten(people, ".hh-person");
  }
}

/** Tells Hearth (through the Pi) that a quiz question was answered right. */
export async function quizRight(question: string) {
  try {
    await fetch("/api/hearth/quiz", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) });
  } catch {
    // The game is a bonus; the quiz goes on.
  }
}
