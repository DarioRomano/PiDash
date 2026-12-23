// Makes the dashboard on the project page that visitors can try (site/demo):
// the real pages, with a recording of what the Pi would answer.
//
// The recording is made from PiDash's development mode, with its sample
// photos and devices. What stands in for the Pi is scripts/site-demo/shim.js.
//
// Run with: make site-demo   (after "make build")
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const { startPiDash } = require("../web/e2e/harness.cjs");
const { samplePhotos, sampleFilms, atHour, day, upcoming } = require("./site-samples.cjs");

atHour(8); // the recording is of a morning, whenever it is made

const HERE = path.join(__dirname, "site-demo");
const DIST = path.join(__dirname, "..", "web", "dist");
const OUT = path.join(__dirname, "..", "site", "demo");
const PHOTOS = samplePhotos();
const FILMS = sampleFilms(PHOTOS);

const CONFIG = `
sounds = false
app_row_timeout = 0
hidden_tiles = ["desktop", "power", "sound", "bluetooth", "sleep"]

[weather]
radar = false

[hearth]
url = "http://127.0.0.1:1"
key = "hd_e2e0123456789abcdef"
cats_stay = true

[departures]
stop = "Lake"

[pihole]
url = "http://127.0.0.1:1"

[videos]
source = "folder"
folders = ["${FILMS}"]

[photos]
source = "folder"
motion = "off"

[photos.folder]
path = "${PHOTOS}"

[[apps]]
id = "youtube"
name = "YouTube"
url = "https://www.youtube.com/tv"

[[apps]]
id = "netflix"
name = "Netflix"
url = "https://www.netflix.com/browse"

[[apps]]
id = "spotify"
name = "Spotify"
url = "https://open.spotify.com/"
`;

// The photo the demo begins with, and those after it.
const FIRST = ["first-light.jpg", "morning-mist.jpg", "ridges.jpg", "blue-hour.jpg", "midday.jpg"];

(async () => {
  const pi = await startPiDash(CONFIG);
  const ask = async (url) => {
    const res = await fetch(pi.base + url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res;
  };
  try {
    const { folders } = await (await ask("/api/photos/folders")).json();
    await fetch(pi.base + "/api/photos/selection", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folders, recursive: true }) });
    for (let i = 0; ; i++) {
      if ((await (await ask("/api/photos/playlist?limit=200")).json()).items.length === 12) break;
      if (i > 100) throw new Error("the sample photos were not found");
      await new Promise((r) => setTimeout(r, 100));
    }

    // What the Pi sends by itself, on connecting.
    const now = new Date();
    const stream = new AbortController();
    setTimeout(() => stream.abort(), 2500);
    let sent = "";
    try {
      for await (const chunk of (await fetch(pi.base + "/events", { signal: stream.signal })).body) sent += Buffer.from(chunk).toString();
    } catch (e) {
      if (e.name !== "AbortError") throw e;
    }
    const last = new Map(); // the latest word of each kind
    for (const [, type, data] of sent.matchAll(/^event: (\S+)\ndata: (.*)$/gm)) {
      const said = JSON.parse(data);
      if (type === "config") Object.assign(said, { whats_new: [], art: false, version: "" });
      if (type === "art" || said === null) continue;
      if (said.provider === "system") Object.assign(said.data, { hostname: "raspberrypi", addresses: ["192.168.1.20"], cpuTempC: 48 });
      if (said.provider === "weather") said.data.timezone = ""; // the visitor's own
      last.set(type + (said.provider ?? ""), { type, data: JSON.stringify(said) });
    }

    // What the dashboard asks for.
    const get = {};
    for (const url of ["/api/update", "/api/bluetooth", "/api/pihole", "/api/hearth", "/api/status", "/api/photos/quiz", "/api/photos/playlist", "/api/videos?path=",]) {
      const query = { "/api/photos/quiz": "?n=10", "/api/photos/playlist": "?limit=200" }[url] ?? "";
      const res = await fetch(pi.base + url + query);
      if (res.ok) get[url] = await res.text();
      else console.log("left out:", url, res.status);
    }
    const playlist = JSON.parse(get["/api/photos/playlist"]);
    const place = (item) => (FIRST.includes(item.name) ? FIRST.indexOf(item.name) : FIRST.length);
    playlist.items.sort((a, b) => place(a) - place(b));
    get["/api/photos/playlist"] = JSON.stringify(playlist);

    get["/api/hearth"] = JSON.stringify({ ...JSON.parse(get["/api/hearth"]), upcoming: upcoming() });

    fs.rmSync(OUT, { recursive: true, force: true });
    for (const dir of ["assets", "photos", "covers", "icons"]) fs.mkdirSync(path.join(OUT, dir), { recursive: true });
    const images = {};
    // Photos and covers, no larger than they are shown.
    const keep = async (url, name, width) => {
      const file = path.join(OUT, name);
      fs.writeFileSync(file, Buffer.from(await (await ask(url)).arrayBuffer()));
      if (width) execFileSync("python3", ["-c", "import sys; from PIL import Image; p, w = sys.argv[1], int(sys.argv[2]); i = Image.open(p).convert('RGB'); i.thumbnail((w, w)); i.save(p, quality=80, progressive=True)", file, String(width)]);
    };
    for (const item of playlist.items) {
      images["/photos/" + item.key] = "photos/" + item.name;
      await keep(`/photos/${item.key}?v=${item.v}`, "photos/" + item.name, 1600);
    }
    for (const [i, entry] of JSON.parse(get["/api/videos?path="]).entries.filter((e) => e.cover).entries()) {
      const url = `/api/videos/cover?path=${encodeURIComponent(entry.path)}&v=${entry.cover}`;
      images[url] = `covers/${i}.jpg`;
      await keep(url, `covers/${i}.jpg`, 480);
    }
    for (const app of (await (await ask("/api/apps")).json()).apps.filter((a) => a.hasIcon)) {
      images[`/api/apps/${app.id}/icon`] = `icons/${app.id}.svg`;
      await keep(`/api/apps/${app.id}/icon`, `icons/${app.id}.svg`);
    }

    const data = { recorded: { at: now.toISOString(), day: day(), hour: now.getHours(), minute: now.getMinutes(), second: now.getSeconds() }, get, events: [...last.values()], images };
    // No address of this computer's folders goes along.
    const text = JSON.stringify(data, null, 1).replaceAll(PHOTOS, "/home/pi/Photos").replaceAll(FILMS, "/home/pi/Videos").replaceAll(path.basename(PHOTOS), "Photos");
    fs.writeFileSync(path.join(OUT, "data.js"), `// Made by scripts/site-demo.cjs.\nwindow.PIDASH_DEMO = ${text};\n`);

    // The dashboard's page and code, with addresses that work in a folder.
    let html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
    for (const [, name] of html.matchAll(/"\/assets\/([^"]+)"/g)) {
      if (name.endsWith(".css")) {
        // Its fonts stand beside it.
        const css = fs.readFileSync(path.join(DIST, "assets", name), "utf8").replace(/url\((["']?)\/assets\/([^"')]+)\1\)/g, (_, quote, font) => {
          fs.copyFileSync(path.join(DIST, "assets", font), path.join(OUT, "assets", font));
          return `url(${font})`;
        });
        fs.writeFileSync(path.join(OUT, "assets", name), css);
        continue;
      }
      let code = fs.readFileSync(path.join(DIST, "assets", name), "utf8");
      if (name.endsWith(".js")) code = code.replaceAll('"/settings?from=tv"', '"settings.html?from=tv"');
      fs.writeFileSync(path.join(OUT, "assets", name), code);
    }
    html = html.replaceAll('"/assets/', '"assets/').replace("<title>", '<meta name="robots" content="noindex" />\n    <script src="data.js"></script>\n    <script src="shim.js"></script>\n    <title>');
    // On the TV the cats take a moment to notice that a page was opened over
    // them; whoever tries things here is quicker than that.
    html = html.replace("</head>", "  <style>#stage.panel-open #cats, #stage.rail-open #cats { opacity: 0; } #cats { transition: opacity 0.2s; }</style>\n  </head>");
    fs.writeFileSync(path.join(OUT, "index.html"), html);
    for (const name of ["shim.js", "settings.html"]) fs.copyFileSync(path.join(HERE, name), path.join(OUT, name));

    // The two cats, for the page around the demo: Haku asleep (two pictures side by side, he breathes) and Milo sitting.
    const { drawCat, W, H } = await import("../web/src/pixelcats.ts");
    for (const [name, frames] of [["haku", [drawCat("haku", "sleep", 0, "bell"), drawCat("haku", "sleep", 1, "bell")]], ["milo", [drawCat("milo", "sit", 0, "bowtie")]]]) {
      const input = Buffer.concat(frames.map((f) => Buffer.from(f.buffer)));
      execFileSync("python3", ["-c", "import sys; from PIL import Image; out, w, h = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); d = sys.stdin.buffer.read(); n = len(d) // (w * h * 4); s = Image.new('RGBA', (w * n, h)); [s.paste(Image.frombytes('RGBA', (w, h), d[i * w * h * 4 : (i + 1) * w * h * 4]), (i * w, 0)) for i in range(n)]; s.save(out)", path.join(OUT, "..", "img", name + ".png"), String(W), String(H)], { input });
    }
    console.log("wrote", OUT);
  } finally {
    await pi.stop();
    fs.rmSync(PHOTOS, { recursive: true, force: true });
    fs.rmSync(path.dirname(FILMS), { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
