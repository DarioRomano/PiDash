// The household's Hearth (shopping lists and recipes on the NAS) on the TV:
// a page with the week's quests, who did what, and how the cats are doing;
// and the cats themselves, Haku and Milo, who wander across the dashboard
// now and then. Haku is chill and steals Milo's food; Milo zooms about.
// When the household finishes a quest, they parade across with the news.
import { drawCat, FRAMES, H, W, type CatName, type Pose } from "./pixelcats";
import { t } from "./i18n";
import { play } from "./sfx";
import type { Action } from "./types";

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
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

// --- The cats' pictures ---------------------------------------------------------------

const frames = new Map<string, string>();
function frameUrl(name: CatName, pose: Pose, frame: number): string {
  const key = `${name}-${pose}-${frame}`;
  let url = frames.get(key);
  if (!url) {
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    c.getContext("2d")!.putImageData(new ImageData(drawCat(name, pose, frame) as Uint8ClampedArray<ArrayBuffer>, W, H), 0, 0);
    url = c.toDataURL();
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
    this.el.src = frameUrl(this.name, pose, 0);
    if (FRAMES[pose] > 1) {
      this.timer = window.setInterval(() => {
        this.frame = (this.frame + 1) % FRAMES[pose];
        this.el.src = frameUrl(this.name, pose, this.frame);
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

/**
 * Haku and Milo on the dashboard. Every few minutes one of a few short
 * scenes plays along the bottom of the screen; never while a page is open,
 * an app runs, or at night.
 */
export class TVCats {
  private haku = new Sprite("haku", 3);
  private milo = new Sprite("milo", 3);
  private bowl = el("div", "tv-bowl", "MILO");
  private banner = el("div", "tv-cat-banner");
  private playing = false;
  private enabled = false;
  private timer = 0;

  constructor(private root: HTMLElement, private quiet: () => boolean) {
    for (const s of [this.milo, this.haku]) {
      const box = el("div", "tv-cat-box");
      box.append(el("div", "tv-bubble"), s.el);
      root.append(box);
    }
    root.append(this.bowl, this.banner);
  }

  private box(s: Sprite) {
    return s.el.parentElement as HTMLDivElement;
  }

  setEnabled(on: boolean) {
    if (on === this.enabled) return;
    this.enabled = on;
    this.root.classList.toggle("on", on);
    window.clearTimeout(this.timer);
    if (on) this.schedule(60_000 + Math.random() * 60_000);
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

  /** Moves a cat to x (px from the left) over ms, in a pose. */
  private async go(s: Sprite, x: number, ms: number, pose: Pose) {
    const box = this.box(s);
    const from = parseFloat(box.dataset.x ?? "0");
    s.face(x < from);
    s.set(pose);
    box.style.transition = `transform ${ms}ms linear`;
    box.style.transform = `translateX(${x}px)`;
    box.dataset.x = String(x);
    await sleep(ms);
  }

  private place(s: Sprite, x: number, pose: Pose) {
    const box = this.box(s);
    box.style.transition = "none";
    box.style.transform = `translateX(${x}px)`;
    box.dataset.x = String(x);
    s.set(pose);
  }

  private async scene(kind?: string) {
    if (!this.enabled) return;
    if (this.playing || (this.quiet() && !kind)) return this.schedule(60_000);
    this.playing = true;
    this.root.classList.add("playing");
    const width = window.innerWidth;
    const off = -W * 3 - 40;
    const gone = width + 40;
    try {
      switch (kind ?? pick(["zoom", "stroll", "chase", "theft"])) {
        case "zoom":
          this.place(this.milo, off, "run");
          await this.go(this.milo, gone, 3500, "run");
          break;
        case "stroll":
          this.place(this.haku, gone, "walk");
          await this.go(this.haku, width * 0.44, 9000, "walk"); // the middle: between the clock and the weather
          this.haku.set("loaf");
          this.say(this.haku, pick(["…", "*slow blink*", "prrt."]));
          await sleep(14_000);
          this.say(this.haku, "");
          await this.go(this.haku, gone, 9000, "walk");
          break;
        case "chase":
          this.place(this.haku, off, "run");
          this.place(this.milo, off - 260, "run");
          void this.go(this.haku, gone, 4200, "run");
          await this.go(this.milo, gone + 200, 4600, "run");
          break;
        case "theft": {
          this.bowl.classList.add("shown");
          this.place(this.haku, gone, "walk");
          await this.go(this.haku, width * 0.18 + 60, 10_000, "walk");
          this.haku.set("eat");
          this.say(this.haku, t("nom."));
          await sleep(5000);
          this.place(this.milo, off, "run");
          await this.go(this.milo, width * 0.18 + 60 + W * 3 + 30, 2500, "run");
          this.milo.set("sit");
          this.milo.face(true);
          this.say(this.milo, t("hey! that's mine!"));
          await sleep(4000);
          this.say(this.milo, "");
          this.say(this.haku, "");
          void this.go(this.haku, off, 6000, "run");
          await this.go(this.milo, off - 200, 6600, "run");
          this.bowl.classList.remove("shown");
          break;
        }
      }
    } finally {
      this.place(this.haku, -1000, "sit");
      this.place(this.milo, -1000, "sit");
      this.playing = false;
      this.root.classList.remove("playing");
      this.schedule(180_000 + Math.random() * 180_000);
    }
  }

  /** Both cats parade across with news, e.g. a quest the household finished. */
  async celebrate(text: string) {
    if (!this.enabled || this.playing) return;
    this.banner.textContent = text;
    this.banner.classList.add("shown");
    this.playing = true;
    this.root.classList.add("playing");
    const width = window.innerWidth;
    this.place(this.milo, -W * 3 - 40, "run");
    this.place(this.haku, -W * 3 * 2 - 120, "run");
    this.say(this.milo, "♥ ♥ ♥");
    void this.go(this.haku, width + 60, 7000, "run");
    await this.go(this.milo, width + 260, 6600, "run");
    this.say(this.milo, "");
    this.banner.classList.remove("shown");
    this.playing = false;
    this.root.classList.remove("playing");
  }

  /** Milo hops by to say well done (a right answer in the quiz). */
  async cheer(text: string) {
    if (!this.enabled || this.playing) return;
    this.playing = true;
    this.root.classList.add("playing");
    const width = window.innerWidth;
    // He sits in the middle of the bottom edge, between the clock and the weather.
    this.place(this.milo, width + 40, "run");
    await this.go(this.milo, width * 0.46, 1400, "run");
    this.milo.set("sit");
    this.say(this.milo, text);
    await sleep(2200);
    this.say(this.milo, "");
    await this.go(this.milo, width + 40, 1400, "run");
    this.place(this.milo, -1000, "sit");
    this.playing = false;
    this.root.classList.remove("playing");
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
      img.width = W * 3;
      img.height = H * 3;
      img.alt = "";
      img.src = frameUrl(name, p.mood === "asleep" ? "sleep" : name === "haku" ? "loaf" : "sit", 0);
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
    const quests = el("div", "hh-quests");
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
    cols.append(quests, people);
    page.append(cols);
    page.append(el("p", "hh-note", t("Right answers in the photo quiz count towards the quests.")));
    this.root.replaceChildren(page);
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
