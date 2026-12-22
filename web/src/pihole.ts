// The Pi-hole's page: how the last 24 hours went (queries, what was blocked,
// hour by hour), what was blocked most and which devices asked most, and its
// blocking, to pause for a while and switch on again. It is the Pi-hole's
// own web interface in short, readable from the sofa.
import { t } from "./i18n";
import { postJSON, sayRefusal, toast, UNREACHABLE } from "./notify";
import { play } from "./sfx";
import type { Action } from "./types";

interface Count {
  name: string;
  count: number;
}
export interface PiholeOverview {
  queries: number;
  blocked: number;
  percent: number;
  domains: number;
  updated?: number;
  clients: number;
  blocking: string;
  until?: number;
  history: { at: number; total: number; blocked: number }[];
  topBlocked?: Count[];
  topDevices?: Count[];
  now: number;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

const SVG = "http://www.w3.org/2000/svg";
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

// How often the page asks again while it is open.
const REFRESH_MS = 10_000;

/** The pauses on offer, in minutes; 0 is until switched on again. */
const PAUSES = [1, 5, 10, 30, 60, 0];

/** A pause's button, in words. */
function pauseLabel(minutes: number): string {
  if (minutes === 0) return t("Until switched on");
  if (minutes === 60) return t("1 hour");
  return t("{n} min", { n: minutes });
}

/** A round number at or above n, for the top of the chart's scale, close enough that the bars use the height. */
export function niceCeiling(n: number): number {
  if (n <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(n)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= n) return m * p;
  return 10 * p;
}

/** The 10-minute slots of the last 24 hours, added up hour by hour: 24 bars, the last for the hour now. */
export function hourly(o: PiholeOverview): { hour: number; allowed: number; blocked: number }[] {
  const nowHour = Math.floor(o.now / 3600);
  const bars = Array.from({ length: 24 }, (_, i) => ({ hour: nowHour - 23 + i, allowed: 0, blocked: 0 }));
  for (const s of o.history) {
    const i = Math.floor(s.at / 3600) - (nowHour - 23);
    if (i < 0 || i >= 24) continue;
    bars[i].blocked += s.blocked;
    bars[i].allowed += Math.max(0, s.total - s.blocked);
  }
  return bars;
}

export class PiholePage {
  private opened = false;
  private last: PiholeOverview | null = null;
  private timer = 0;
  private hour24 = true;
  private locale: string | undefined;
  /** The button that is highlighted, -1 for none: OK alone changes nothing. */
  private at = -1;
  /** Whether it was blocking when the buttons were last drawn: other buttons mean another highlight. */
  private wasOn: boolean | null = null;
  private buttons: { el: HTMLButtonElement; run: () => void }[] = [];
  private countdown = 0;
  private busy = false;

  constructor(
    private root: HTMLElement,
    private onToggle: (open: boolean) => void,
    /** What the tile says has changed: the app row is to be drawn anew. */
    private onChange: () => void,
  ) {
    root.addEventListener("click", (e) => {
      e.stopPropagation();
      this.close();
    });
  }

  get isOpen() {
    return this.opened;
  }

  configure(hour24: boolean, locale: string | undefined) {
    this.hour24 = hour24;
    this.locale = locale;
  }

  /** The tile's line: how much was blocked, or that blocking is paused. */
  get sub(): string | undefined {
    const o = this.last;
    if (!o) return undefined;
    if (o.blocking !== "enabled") return t("paused: ads get through");
    return t("{n} % blocked", { n: o.percent.toFixed(o.percent < 10 ? 1 : 0) });
  }

  /** Asks the Pi again; returns whether it answered. */
  async look(): Promise<boolean> {
    try {
      const res = await fetch("/api/pihole", { cache: "no-store" });
      if (!res.ok) {
        if (this.opened) this.problem((await res.text()).trim());
        return false;
      }
      const before = this.sub;
      this.last = (await res.json()) as PiholeOverview;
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
    this.at = -1;
    if (this.last) this.render(this.last);
    else this.root.replaceChildren(el("h2", "", "Pi-hole"), el("p", "grid-note", t("Loading…")));
    void this.refresh();
  }

  close() {
    if (!this.opened) return;
    this.opened = false;
    window.clearTimeout(this.timer);
    window.clearInterval(this.countdown);
    this.root.classList.remove("open");
    this.root.setAttribute("aria-hidden", "true");
    this.onToggle(false);
  }

  private async refresh() {
    window.clearTimeout(this.timer);
    if (!this.opened) return;
    if ((await this.look()) && this.opened && this.last && !this.busy) this.render(this.last);
    if (this.opened) this.timer = window.setTimeout(() => void this.refresh(), REFRESH_MS);
  }

  handle(action: Action): boolean {
    if (!this.opened) return false;
    switch (action) {
      case "back":
      case "home":
        play("back");
        this.close();
        break;
      case "left":
      case "right": {
        // The buttons: the first press highlights one, the next ones move.
        if (this.buttons.length === 0) break;
        const to = this.at < 0 ? (action === "right" ? 0 : this.buttons.length - 1) : this.at + (action === "right" ? 1 : -1);
        if (to < 0 || to >= this.buttons.length) {
          play("edge");
          break;
        }
        play("move");
        this.mark(to);
        break;
      }
      case "down":
      case "up":
        if (this.at < 0 && this.buttons.length > 0) {
          play("move");
          this.mark(0);
        } else play("edge");
        break;
      case "select":
        // Only a highlighted button does something: a stray OK pauses nothing.
        if (this.at < 0 || !this.buttons[this.at]) {
          play("edge");
          if (this.buttons.length > 0) this.mark(0);
          break;
        }
        play("select");
        this.buttons[this.at].run();
        break;
      default:
        play("edge");
    }
    return true;
  }

  private mark(i: number) {
    this.at = i;
    this.buttons.forEach((b, j) => b.el.classList.toggle("focused", j === i));
  }

  private time(seconds: number) {
    return new Date(seconds * 1000).toLocaleTimeString(this.locale, { hour: "2-digit", minute: "2-digit", hour12: !this.hour24 });
  }

  private number(n: number) {
    return n.toLocaleString(this.locale);
  }

  private problem(text: string) {
    this.root.replaceChildren(el("h2", "", "Pi-hole"), el("p", "grid-note", text), el("div", "help-foot", t("Back closes")));
  }

  /** Pauses blocking for so many minutes (0: until switched on), or with -1 switches it on. */
  private async set(minutes: number) {
    if (this.busy) return;
    this.busy = true;
    try {
      const res = await postJSON("/api/pihole/blocking", minutes < 0 ? { on: true } : { on: false, minutes });
      if (!res.ok) {
        await sayRefusal(res, 10000);
        return;
      }
      this.last = (await res.json()) as PiholeOverview;
      this.onChange();
      toast(minutes < 0 ? t("Ads are blocked again.") : minutes === 0 ? t("Blocking is paused until it is switched on again.") : minutes === 1 ? t("Blocking is paused for 1 minute.") : t("Blocking is paused for {n} minutes.", { n: minutes }), 5000);
    } catch {
      toast(UNREACHABLE, 6000);
    } finally {
      this.busy = false;
    }
    this.at = -1;
    if (this.opened && this.last) this.render(this.last);
  }

  /** How long a pause has left, as minutes and seconds. */
  private left(until: number): string {
    const s = Math.max(0, Math.round(until - Date.now() / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  }

  /** The state, large, and the buttons that change it. */
  private control(o: PiholeOverview): HTMLElement {
    const on = o.blocking === "enabled";
    // A pause that ran out: the highlight does not pass to a button that pauses.
    if (this.wasOn !== on) this.at = -1;
    this.wasOn = on;
    const box = el("section", `ph-control ${on ? "ph-on" : "ph-off"}`);
    const banner = el("div", "ph-banner");
    banner.append(el("span", "ph-dot"));
    const words = el("div", "ph-words");
    words.append(el("div", "ph-big", on ? t("Ads are blocked") : t("Blocking is paused: ads get through")));
    const sub = el("div", "ph-small");
    words.append(sub);
    banner.append(words);
    window.clearInterval(this.countdown);
    if (on) sub.textContent = t("Pi-hole filters every device in the home.");
    else if (o.until) {
      const tick = () => {
        sub.textContent = t("Back on at {time} · {left} left", { time: this.time(o.until!), left: this.left(o.until!) });
        if (Date.now() / 1000 >= o.until!) void this.refresh();
      };
      tick();
      this.countdown = window.setInterval(tick, 1000);
    } else sub.textContent = o.blocking === "disabled" ? t("Until it is switched on again.") : t("Pi-hole says: {state}", { state: o.blocking });
    box.append(banner);

    const row = el("div", "ph-buttons");
    this.buttons = [];
    const add = (label: string, run: () => void, wide = false) => {
      const b = el("button", `ph-button${wide ? " ph-wide" : ""}`, label);
      b.type = "button";
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        run();
      });
      this.buttons.push({ el: b, run });
      row.append(b);
    };
    if (on) {
      row.append(el("span", "ph-row-label", t("Pause for")));
      for (const minutes of PAUSES) add(pauseLabel(minutes), () => void this.set(minutes));
    } else add(t("Switch blocking on now"), () => void this.set(-1), true);
    box.append(row);
    if (this.at >= this.buttons.length) this.at = -1;
    if (this.at >= 0) this.mark(this.at);
    return box;
  }

  private render(o: PiholeOverview) {
    const head = el("div", "ph-head");
    head.append(el("h2", "", "Pi-hole"));
    const control = this.control(o);

    const stats = el("div", "ph-stats");
    const stat = (value: string, label: string, sub = "") => {
      const s = el("div", "ph-stat");
      s.append(el("div", "ph-value", value), el("div", "ph-label", label));
      if (sub) s.append(el("div", "ph-sub", sub));
      stats.append(s);
    };
    stat(this.number(o.queries), t("Queries"), t("{n} devices", { n: o.clients }));
    stat(this.number(o.blocked), t("Blocked"));
    stat(`${o.percent.toFixed(1)} %`, t("Blocked share"));
    stat(this.number(o.domains), t("Domains on the block lists"), o.updated ? t("updated {date}", { date: new Date(o.updated * 1000).toLocaleDateString(this.locale, { day: "numeric", month: "short" }) }) : "");

    const chart = el("section", "ph-chart");
    const title = el("div", "ph-chart-head");
    title.append(el("h3", "", t("Last 24 hours")));
    const legend = el("div", "ph-legend");
    for (const [cls, name] of [
      ["ph-allowed", t("Allowed")],
      ["ph-blocked", t("Blocked")],
    ]) {
      const item = el("span", "ph-key");
      item.append(el("i", cls), document.createTextNode(name));
      legend.append(item);
    }
    title.append(legend);
    chart.append(title, this.bars(o));

    const page = el("div", "ph-page");
    page.append(head, control, stats, chart);
    if (o.topBlocked?.length || o.topDevices?.length) {
      const lists = el("div", "ph-lists");
      const list = (heading: string, rows: Count[]) => {
        const box = el("section", "ph-list");
        box.append(el("h3", "", heading));
        const top = Math.max(1, ...rows.map((r) => r.count));
        for (const r of rows.slice(0, 4)) {
          const row = el("div", "ph-row");
          const name = el("div", "ph-name", r.name);
          name.dataset.noTranslate = "";
          const share = el("div", "ph-share");
          const fill = el("i", "");
          fill.style.width = `${Math.max(2, (100 * r.count) / top)}%`;
          share.append(fill);
          row.append(name, share, el("div", "ph-count", this.number(r.count)));
          box.append(row);
        }
        lists.append(box);
      };
      if (o.topBlocked?.length) list(t("Blocked most"), o.topBlocked);
      if (o.topDevices?.length) list(t("Asking most"), o.topDevices);
      page.append(lists);
    }
    page.append(el("div", "help-foot", t("◀ ▶ choose a button · OK presses it · Back closes")));
    this.root.replaceChildren(page);
  }

  /** The day as 24 bars: allowed queries below, blocked ones on top. */
  private bars(o: PiholeOverview): SVGSVGElement {
    const W = 1680;
    const H = 180;
    const left = 70; // room for the scale's numbers
    const bottom = 40; // room for the hours
    const top = 10;
    const data = hourly(o);
    const max = niceCeiling(Math.max(...data.map((d) => d.allowed + d.blocked)));
    const plotW = W - left;
    const plotH = H - bottom - top;
    const slot = plotW / data.length;
    const barW = slot - 10;
    const y = (v: number) => top + plotH - (v / max) * plotH;
    const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "ph-bars", role: "img", "aria-label": t("Queries per hour, allowed and blocked, over the last 24 hours") });
    // A recessive scale: the bottom, the middle and the top.
    for (const v of [0, max / 2, max]) {
      root.append(svg("line", { x1: left, x2: W, y1: y(v), y2: y(v), class: v === 0 ? "ph-base" : "ph-grid" }));
      const label = svg("text", { x: left - 14, y: y(v) + 8, "text-anchor": "end", class: "ph-axis" });
      label.textContent = this.number(v);
      root.append(label);
    }
    data.forEach((d, i) => {
      const x = left + i * slot + 5;
      const group = svg("g", {});
      const tip = svg("title", {});
      tip.textContent = `${this.time(d.hour * 3600)}: ${t("{n} allowed", { n: this.number(d.allowed) })}, ${t("{n} blocked", { n: this.number(d.blocked) })}`;
      group.append(tip);
      // Allowed from the baseline; blocked above it, apart by the surface's
      // 2 points, with the round end at the top of the stack.
      const hA = (d.allowed / max) * plotH;
      const hB = (d.blocked / max) * plotH;
      const r = Math.min(4, barW / 2);
      if (hA > 0) {
        const roundTop = hB < 2;
        group.append(svg("path", { d: bar(x, y(0), barW, hA, roundTop ? r : 0), class: "ph-allowed" }));
      }
      if (hB > 0) {
        const gap = hA > 0 ? 2 : 0;
        const base = y(0) - hA - gap;
        group.append(svg("path", { d: bar(x, base, barW, Math.max(1, hB), r), class: "ph-blocked" }));
      }
      root.append(group);
      // Every third hour named, and the one now.
      if (i % 3 === 2 || i === data.length - 1) {
        const label = svg("text", { x: x + barW / 2, y: H - 8, "text-anchor": "middle", class: "ph-axis" });
        label.textContent = i === data.length - 1 ? t("now") : this.time(d.hour * 3600);
        root.append(label);
      }
    });
    return root;
  }
}

/** A bar from the baseline up: square at the bottom, rounded by r at the top. */
function bar(x: number, baseY: number, w: number, h: number, r: number): string {
  const topY = baseY - h;
  const rr = Math.min(r, h);
  return `M${x},${baseY}V${topY + rr}Q${x},${topY} ${x + rr},${topY}H${x + w - rr}Q${x + w},${topY} ${x + w},${topY + rr}V${baseY}Z`;
}
