// Takes the screenshots shown on the project page (site/img).
//
// They are pictures of the real pages, driven the way a TV remote drives
// them, on PiDash's development mode with its sample photos and devices.
//
// Run with: make site-shots   (after "make build")
const fs = require("node:fs");
const path = require("node:path");
const { startPiDash, openPage, closeBrowser, remoteFor } = require("../web/e2e/harness.cjs");
const { samplePhotos, sampleFilms, atHour, upcoming } = require("./site-samples.cjs");

const OUT = path.join(__dirname, "..", "site", "img");
const PHOTOS = samplePhotos();
const FILMS = sampleFilms(PHOTOS);

const CONFIG = `
clock_position = "bottom-left"

[videos]
source = "folder"
folders = ["${FILMS}"]

[pihole]
url = "http://127.0.0.1:1"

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

[[apps]]
id = "synology-photos"
name = "Synology Photos"
url = "http://nas.local:5000"
`;

// The pictures of the household's side: its cats, its calendar, the trams.
const AT_HOME = `
[hearth]
url = "http://127.0.0.1:1"
key = "hd_e2e0123456789abcdef"
cats_stay = true

[departures]
stop = "Lake"
`;

async function shot(page, name) {
  await page.waitForTimeout(700); // let movement settle
  await page.screenshot({ path: path.join(OUT, name + ".jpg"), type: "jpeg", quality: 84 });
  console.log("wrote", name + ".jpg");
}

/** Starts PiDash with every album of the sample pictures, and opens the dashboard. */
async function start(config, before = async () => {}) {
  const pi = await startPiDash(config);
  const folders = (await (await fetch(pi.base + "/api/photos/folders")).json()).folders;
  await fetch(pi.base + "/api/photos/selection", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folders, recursive: true }) });

  const page = await openPage(pi.base);
  await before(page);
  const remote = remoteFor(page, pi.base);
  await page.waitForFunction(() => document.getElementById("backdrop").classList.contains("has-photo"), null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  // Flips through the photos until the one from that day is showing.
  const showPhoto = async (date) => {
    for (let i = 0; i < 40; i++) {
      if ((await page.evaluate(() => document.getElementById("caption").textContent)).includes(date)) return;
      await remote.press("right");
      await page.waitForTimeout(2200); // the fade
    }
    throw new Error("no photo dated " + date);
  };
  const focusTile = async (label) => {
    for (let i = 0; i < 24; i++) {
      if ((await page.evaluate(() => document.querySelector(".tile.focused .tile-label")?.textContent)) === label) return;
      await remote.press("right");
    }
    throw new Error("no tile " + label);
  };
  return { pi, page, remote, showPhoto, focusTile };
}

/** Has the pretend household's Hearth know what is on. */
async function withCalendar(page) {
  await page.route("**/api/hearth", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), upcoming: upcoming() } });
  });
  await page.reload();
}

/** A morning at home: what is on, the next trams, a cat on the clock; and the cats' own page. */
async function atHome() {
  const { pi, page, remote, showPhoto, focusTile } = await start(CONFIG + AT_HOME, withCalendar);
  await showPhoto("May 18, 2023");
  // Until both cats are on the screen and have lain down.
  await page.waitForFunction(() => [...document.querySelectorAll("#cats .tv-cat-box")].every((b) => b.getBoundingClientRect().left > 0), null, { timeout: 30000 });
  await page.waitForTimeout(9000);
  await shot(page, "morning");
  await remote.press("select");
  await focusTile("Haku & Milo");
  await remote.press("select");
  await page.waitForSelector("#hearth.open .hh-pet");
  await page.waitForTimeout(3000); // the cats leave for their page
  await shot(page, "hearth");
  await pi.stop();
}

/** The two other looks, on photos that show what they do. */
async function looks() {
  for (const [look, date] of [["framed", "October 5, 2024"], ["line", "June 21, 2025"]]) {
    const { pi, page, showPhoto } = await start(`look = "${look}"\n` + CONFIG + AT_HOME.replace("cats_stay = true", "no_cats = true"), withCalendar);
    await showPhoto(date);
    await shot(page, "look-" + look);
    await page.context().close();
    await pi.stop();
  }
}

/** The app row, in the evening. */
async function evening() {
  const { pi, page, remote, showPhoto, focusTile } = await start(CONFIG);
  await showPhoto("August 15, 2025");
  await remote.press("select");
  await focusTile("Netflix");
  await shot(page, "apps");
  await pi.stop();
}

/** Night mode: a dim clock and nothing else. */
async function night() {
  const { pi, page } = await start('night_start = "22:30"\nnight_end = "06:30"\n' + CONFIG);
  await page.waitForFunction(() => document.getElementById("stage").classList.contains("night"), null, { timeout: 90000 });
  await page.waitForTimeout(2000);
  await shot(page, "night");
  await pi.stop();
}

(async () => {
  atHour(8);
  const { pi, page, remote, showPhoto, focusTile } = await start(CONFIG);
  try {
    await remote.press("up"); // weather and the photo's caption too
    await showPhoto("August 14, 2025");
    await shot(page, "dashboard");

    await remote.press("weather");
    await page.waitForTimeout(600);
    await shot(page, "weather");
    await remote.press("back");

    await showPhoto("June 21, 2025");
    await remote.press("select");
    await focusTile("Status");
    await remote.press("select");
    await page.waitForTimeout(2600);
    await shot(page, "status");
    await remote.press("back");

    // The Pi-hole's page (development mode's pretend Pi-hole).
    await remote.press("select");
    await focusTile("Pi-hole");
    await remote.press("select");
    await page.waitForSelector("#pihole.open .ph-bars");
    await shot(page, "pihole");
    await remote.press("back");

    // The Videos page, with one film begun: it was started, and the player
    // remembers where it stopped (here the script writes what mpv would).
    await fetch(pi.base + "/api/videos/play", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: "0:Sintel.mkv" }) });
    await fetch(pi.base + "/api/apps/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const later = path.join(pi.dir, "data", "pidash", "videos", "mpv", "watch_later");
    fs.mkdirSync(later, { recursive: true });
    const mark = require("node:crypto").createHash("md5").update(path.join(FILMS, "Sintel.mkv")).digest("hex").toUpperCase();
    fs.writeFileSync(path.join(later, mark), "start=2275.0\n");
    await page.evaluate(() => localStorage.removeItem("pidash-videos-at"));
    await remote.press("select");
    await focusTile("Videos");
    await remote.press("select");
    await page.waitForFunction(() => document.querySelectorAll("#grid-page .card").length >= 8);
    await page.waitForFunction(() => [...document.querySelectorAll("#grid-page .card-art img")].every((i) => i.complete), null, { timeout: 60000 });
    await remote.press("down");
    await remote.press("right");
    await remote.press("right");
    await shot(page, "videos");
    await remote.press("menu");

    // The photo quiz: a question about the year, answered rightly.
    await remote.press("select");
    await focusTile("Photo quiz");
    const asked = page.waitForResponse((r) => r.url().includes("/api/photos/quiz"));
    await remote.press("select");
    await page.waitForSelector("#quiz .qz-answer");
    const { questions } = await (await asked).json();
    let at = 0;
    for (; at < 9 && questions[at].kind !== "year"; at++) {
      await remote.press("1");
      await remote.press("select");
    }
    await page.waitForFunction(() => document.querySelector("#quiz .qz-picture img").complete);
    for (let i = 0; i < questions[at].right; i++) await remote.press("down");
    await remote.press("select");
    await shot(page, "quiz");
    await page.context().close();

    // The settings, as they look on the TV.
    const settings = await openPage(pi.base, "/settings?from=tv#sound");
    const tv = remoteFor(settings, pi.base);
    // The highlight starts on the categories; Right goes into the one that is shown.
    await settings.waitForSelector("#groups .tv-focus");
    await settings.waitForTimeout(600);
    await tv.press("right");
    await settings.waitForSelector("#bt-list li");
    const lit = () => settings.evaluate(() => document.querySelector(".tv-focus")?.id ?? "");
    for (let i = 0; i < 90; i++) {
      if ((await lit()) === "bt-search") break;
      await tv.press("down");
      if ((await lit()) === "bt-power") await tv.press("left");
    }
    await tv.press("select"); // look for new devices
    await settings.waitForFunction(() => document.querySelectorAll("#bt-found li").length === 2);
    await shot(settings, "bluetooth");

    await settings.goto(pi.base + "/settings?from=tv#info");
    await settings.reload();
    await settings.waitForSelector("#groups .tv-focus");
    await settings.waitForTimeout(600);
    await tv.press("right");
    await tv.press("select"); // the first field: the on-screen keyboard
    await settings.waitForTimeout(500);
    await shot(settings, "keyboard");

    await atHome();
    for (const [hour, take] of [[15, looks], [20, evening], [23, night]]) {
      await closeBrowser(); // the next one takes up the new hour
      atHour(hour);
      await take();
    }
  } finally {
    await closeBrowser();
    await pi.stop();
    fs.rmSync(PHOTOS, { recursive: true, force: true });
    fs.rmSync(path.dirname(FILMS), { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
