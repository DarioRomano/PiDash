// Stands in for the Pi, so that the real dashboard runs on the project page.
//
// The dashboard's own code (assets/) is used as it is. What it asks the Pi for
// was recorded from PiDash's development mode by scripts/site-demo.cjs and is
// in data.js; what it tells the Pi to do is answered here, and nothing happens.
// The buttons come from the remote drawn on the project page, as messages.
(() => {
  const { recorded, get, events, images } = window.PIDASH_DEMO;

  // --- The time ---------------------------------------------------------------
  // The recording was made at some hour of some morning. The demo always starts
  // at that hour of the visitor's own today, and everything in the recording
  // that has a time (the forecast, the trams) is moved along with it.
  const RealDate = Date;
  const start = new RealDate();
  start.setHours(recorded.hour, recorded.minute, recorded.second, 0);
  const ahead = start.getTime() - RealDate.now();
  const now = () => RealDate.now() + ahead;
  window.Date = class extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(now());
      else super(...args);
    }
    static now() {
      return now();
    }
  };

  const moved = Math.round((start.getTime() - RealDate.parse(recorded.at)) / 60e3) * 60e3;
  const NEAR = 20 * 86400e3; // a photo's date is years away, and stays
  const pad = (n) => String(n).padStart(2, "0");
  const recordedDay = RealDate.parse(recorded.day + "T12:00:00Z");
  const retime = (text) =>
    text
      .replace(/"(\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d))"/g, (whole, iso) => {
        const at = RealDate.parse(iso);
        return Math.abs(at - RealDate.parse(recorded.at)) > NEAR ? whole : JSON.stringify(new RealDate(at + moved).toISOString());
      })
      .replace(/"(\d{4}-\d\d-\d\d)"/g, (whole, day) => {
        const days = Math.round((RealDate.parse(day + "T12:00:00Z") - recordedDay) / 86400e3);
        if (Math.abs(days) * 86400e3 > NEAR) return whole;
        const d = new RealDate(start.getFullYear(), start.getMonth(), start.getDate() + days, 12);
        return `"${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}"`;
      });

  // --- What is asked of the Pi --------------------------------------------------
  const plain = (url) => url.split("?")[0];
  const names = Object.fromEntries((JSON.parse(events.find((e) => e.type === "apps").data).apps ?? []).map((a) => [a.id, a.name]));
  const answer = (status, body) => new Response(body, { status, headers: { "Content-Type": "application/json" } });

  window.fetch = async (url, options = {}) => {
    url = String(url);
    if ((options.method ?? "GET").toUpperCase() === "GET") {
      const body = get[url] ?? get[plain(url)];
      return body === undefined ? answer(404, "this is not part of the demo") : answer(200, retime(body));
    }
    if (url === "/api/apps/start") {
      const { id } = JSON.parse(options.body ?? "{}");
      // 503: the dashboard passes on what the Pi says only when it could not try.
      return answer(503, `on your TV, ${names[id] ?? "this"} would open now.`);
    }
    if (url === "/api/videos/play") return answer(409, "on your TV, the film would start now.");
    if (["/api/alive", "/api/hearth/quiz"].includes(url)) return answer(200, "{}");
    return answer(409, "this needs a real Pi: here it is only a demo.");
  };

  window.EventSource = class extends EventTarget {
    constructor() {
      super();
      const say = (type, data) => this.dispatchEvent(new MessageEvent(type, { data }));
      setTimeout(() => {
        this.dispatchEvent(new Event("open"));
        for (const e of events) say(e.type, retime(e.data));
      });
      // Another look: the Pi would send its settings again with it. What is
      // open over the dashboard is closed, for the look to be seen.
      const dress = (look) => {
        const stage = document.getElementById("stage");
        for (let i = 0; i < 4 && stage.matches(".panel-open, .rail-open, .photo-bar-open"); i++) say("input", JSON.stringify({ action: "back" }));
        const config = JSON.parse(events.find((e) => e.type === "config").data);
        config.display.look = look;
        say("config", JSON.stringify(config));
      };
      addEventListener("message", (e) => {
        if (e.origin !== location.origin) return;
        if (typeof e.data?.pidashLook === "string") return dress(e.data.pidashLook);
        if (typeof e.data?.pidashButton !== "string") return;
        document.getElementById("toast").classList.remove("visible"); // read, and gone on from
        say("input", JSON.stringify({ action: e.data.pidashButton }));
      });
    }
    close() {}
  };

  // Pictures have addresses of the Pi's; here they are files beside this one.
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  Object.defineProperty(HTMLImageElement.prototype, "src", {
    ...src,
    set(url) {
      src.set.call(this, images[url] ?? images[plain(String(url))] ?? url);
    },
  });

  // A dashboard keeps its screen awake; a page being read must not. And it
  // remembers the app used last, which here would be another visit's.
  try {
    Object.defineProperty(navigator, "wakeLock", { value: undefined });
    for (const key of Object.keys(localStorage)) if (key.startsWith("pidash-")) localStorage.removeItem(key);
  } catch {
    /* no storage here: nothing to forget */
  }

  // The project page shows a picture until there is something to see here.
  const ready = setInterval(() => {
    if (!document.getElementById("backdrop")?.classList.contains("has-photo")) return;
    clearInterval(ready);
    parent.postMessage({ pidashReady: true }, location.origin);
  }, 100);
})();
