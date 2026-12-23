import type { CalendarState } from "./types";

const LINES = 5;

type AgendaEvent = CalendarState["events"][number];

/** An event of Hearth's, with its title as written there: no icon, and not who is away. */
type HearthEvent = AgendaEvent & { plain: string };

/** One day or event from Hearth's calendar, as the TV gets it with the household's game. */
export interface HearthOccurrence {
  kind: "event" | "dinner";
  date: string; // the day it starts, 2026-12-24
  until?: string; // the last day of a stay away
  start?: string;
  end?: string;
  allDay: boolean;
  title: string;
  icon: string;
  who?: string[];
  away?: boolean;
}

/** Hearth's events as agenda lines: birthdays, bin days, trips. Dinners stay on the Hearth page. */
export function fromHearth(upcoming: HearthOccurrence[] | undefined): HearthEvent[] {
  const day = (key: string, plus = 0) => {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, m - 1, d + plus);
  };
  const out: HearthEvent[] = [];
  for (const o of upcoming ?? []) {
    if (o.kind !== "event" || !/^\d{4}-\d{2}-\d{2}$/.test(o.date)) continue;
    const title = `${o.icon ? o.icon + " " : ""}${o.title}${o.away && o.who?.length ? ` (${o.who.join(", ")})` : ""}`;
    if (o.allDay || !o.start) {
      const last = o.until && /^\d{4}-\d{2}-\d{2}$/.test(o.until) ? o.until : o.date;
      out.push({ title, plain: o.title, start: day(o.date).toISOString(), end: day(last, 1).toISOString(), allDay: true });
    } else {
      out.push({ title, plain: o.title, start: o.start, end: o.end || o.start, allDay: false });
    }
  }
  return out;
}

/**
 * What tells whether an event of the calendar links and one of Hearth's are
 * the same: the day or the moment it starts, and its title. An emoji in front
 * of the title makes no difference, unless there is nothing else to it.
 */
function sameKey(ev: AgendaEvent, title: string): string {
  const start = new Date(ev.start);
  const words = title.replace(/^[^\p{L}\p{N}]+/u, "") || title;
  return `${ev.allDay ? start.toDateString() : start.getTime()}|${words.trim().toLowerCase()}`;
}

/** The next few events of the calendar, grouped under "Today", "Tomorrow" or the weekday. */
export class Agenda {
  private events: AgendaEvent[] = [];
  private hearth: HearthEvent[] = [];
  private locale: string | undefined;
  private hour24 = true;

  constructor(private root: HTMLElement) {
    // Events pass, and "Tomorrow" becomes "Today", without anything arriving.
    window.setInterval(() => this.render(), 60_000);
  }

  configure(hour24: boolean, locale: string | undefined) {
    this.hour24 = hour24;
    this.locale = locale;
    this.render();
  }

  setEvents(events: AgendaEvent[]) {
    this.events = events;
    this.render();
  }

  /** The household's own calendar from Hearth, shown together with the calendar links. */
  setHearth(events: HearthEvent[]) {
    this.hearth = events;
    this.render();
  }

  private render() {
    const now = new Date();
    const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const today = dayStart(now);
    const time = new Intl.DateTimeFormat(this.locale, { hour: "numeric", minute: "2-digit", hour12: !this.hour24 });
    const weekday = new Intl.DateTimeFormat(this.locale, { weekday: "long" });
    const date = new Intl.DateTimeFormat(this.locale, { weekday: "short", day: "numeric", month: "short" });

    const rows: HTMLElement[] = [];
    let lines = 0;
    let lastDay = "";
    // Both calendars in time order. What is in both (a shared birthday) shows
    // once; what one calendar has twice (a reminder morning and evening) stays.
    const linked = new Set(this.events.map((ev) => sameKey(ev, ev.title)));
    const all = [...this.events, ...this.hearth.filter((ev) => !linked.has(sameKey(ev, ev.plain)))]
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime() || Number(b.allDay) - Number(a.allDay));
    for (const ev of all) {
      const start = new Date(ev.start);
      const end = new Date(ev.end);
      if (end.getTime() <= now.getTime() && !(ev.allDay && end.getTime() > today)) continue; // over
      if (lines++ >= LINES) break;
      // An event that began earlier and is still going on belongs to today.
      const day = Math.max(dayStart(start), today);
      const days = Math.round((day - today) / 86_400_000);
      const label = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days < 7 ? weekday.format(day) : date.format(day);
      const row = document.createElement("div");
      row.className = "agenda-event";
      const when = document.createElement("span");
      when.className = "agenda-time";
      when.textContent = ev.allDay || start.getTime() < day ? "" : time.format(start);
      const what = document.createElement("span");
      what.className = "agenda-title";
      what.textContent = ev.title;
      row.append(what, when);
      if (label === lastDay) {
        rows.push(row);
        continue;
      }
      // A day and its first event are one piece: where room is short, the day
      // is not left standing without anything under it.
      lastDay = label;
      const h = document.createElement("div");
      h.className = "agenda-day";
      h.textContent = label;
      const first = document.createElement("div");
      first.className = "agenda-first";
      first.append(h, row);
      rows.push(first);
    }
    this.root.replaceChildren(...rows);
    this.root.hidden = rows.length === 0;
  }
}
