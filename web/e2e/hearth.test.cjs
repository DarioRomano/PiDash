// Hearth on the TV: Haku & Milo's page, the cats on the dashboard, and the
// photo quiz counting towards the household's quests. The backend's
// development mode stands in a pretend household for Hearth.
//
// Run with: make e2e
const nodeTest = require("node:test");
const { before, after } = nodeTest;
const test = (name, fn) => nodeTest.test(name, { timeout: 180_000 }, fn);
const assert = require("node:assert/strict");
const { startPiDash, openPage, closeBrowser, remoteFor } = require("./harness.cjs");

const HEARTH = '\n[hearth]\nurl = "http://127.0.0.1:1"\nkey = "hd_e2e0123456789abcdef"\n';

let pi;
before(async () => {
  pi = await startPiDash(HEARTH);
});
after(async () => {
  await closeBrowser();
  await pi.stop();
});

async function ready(base) {
  const page = await openPage(base);
  await page.waitForFunction(() => document.getElementById("backdrop").classList.contains("has-photo"), null, { timeout: 20000 });
  await page.waitForTimeout(1500);
  return { page, remote: remoteFor(page, base) };
}

async function focusTile(page, remote, label) {
  for (let i = 0; i < 40; i++) {
    const [at, want] = await page.evaluate((label) => {
      const all = [...document.querySelectorAll(".tile")];
      return [all.findIndex((t) => t.classList.contains("focused")), all.findIndex((t) => t.querySelector(".tile-label")?.textContent === label)];
    }, label);
    if (want < 0) break;
    if (at === want) return;
    await remote.press(at < want ? "right" : "left");
  }
  assert.fail(`no tile called ${label}`);
}

test("Haku & Milo: a tile with the week's quests, a page with the cats, and the quiz counts", async () => {
  const { page, remote } = await ready(pi.base);
  await remote.press("select");
  await focusTile(page, remote, "Haku & Milo");
  assert.match(await page.evaluate(() => document.querySelector(".tile.focused .tile-sub")?.textContent ?? ""), /^\d of 3 quests done$/);
  await remote.press("select");
  await page.waitForSelector("#hearth.open .hh-pet");
  const text = await page.evaluate(() => document.getElementById("hearth").innerText);
  assert.match(text, /Maple Street/);
  assert.match(text, /Haku is chilling/);
  assert.equal(await page.evaluate(() => document.querySelectorAll("#hearth .hh-pet img").length), 2, "both cats, as pixel art");
  assert.equal(await page.evaluate(() => document.querySelectorAll("#hearth .hh-quest").length), 3);
  assert.equal(await page.evaluate(() => document.querySelectorAll("#hearth .hh-person").length), 3);
  assert.match(text, /6 dinners planned \(4 everyday\), 5 cooked, 23 things bought\.\s+Sam was the star with 74 points\./, "how last week went");
  await page.screenshot({ path: process.env.HEARTH_SHOT || "/tmp/pidash-hearth.png" });
  await remote.press("back");
  await page.waitForFunction(() => !document.getElementById("hearth").classList.contains("open"));

  // Right answers in the quiz count towards the TV's quest; Milo says so.
  const couch = async () => (await (await fetch(pi.base + "/api/hearth")).json()).quests[1].progress;
  assert.equal((await fetch(pi.base + "/api/hearth")).status, 200, "the TV may read the game");
  const before = await couch();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("pidash:quiz-right", { detail: "Which year was this?" })));
  await page.waitForFunction(() => document.getElementById("cats").classList.contains("playing"));
  await page.waitForFunction(() => /\+2/.test(document.querySelector("#cats .tv-bubble.shown")?.textContent ?? ""), null, { timeout: 5000 });
  await page.screenshot({ path: (process.env.HEARTH_SHOT || "/tmp/pidash-hearth.png").replace(".png", "-cheer.png") });
  await page.waitForFunction(() => !document.getElementById("cats").classList.contains("playing"), null, { timeout: 10000 });
  assert.equal(await couch(), before + 1, "the answer reached Hearth");

  // Finishing a quest: the cats parade across with the news.
  for (let i = 0; i < 5; i++) await page.evaluate(() => window.dispatchEvent(new CustomEvent("pidash:quiz-right", { detail: "q" })));
  await page.waitForTimeout(800);
  await page.waitForFunction(() => !document.getElementById("cats").classList.contains("playing"), null, { timeout: 15000 });
  await remote.press("select");
  await focusTile(page, remote, "Haku & Milo");
  await remote.press("select");
  // The news waits until the page is closed, so it covers nothing.
  await page.waitForSelector("#hearth.open .hh-quest");
  await page.waitForTimeout(1500);
  assert.equal(await page.evaluate(() => document.querySelector(".tv-cat-banner.shown")), null, "no news over the page");
  await remote.press("back");
  await page.waitForFunction(() => /Quest done: Couch quiz/.test(document.querySelector(".tv-cat-banner")?.textContent ?? ""), null, { timeout: 10000 });
  assert.deepEqual(page.problems, []);
});

const gameOf = async (base) => (await fetch(base + "/api/hearth")).json();
/** The page gets this household instead of the pretend one; set() changes it. */
async function household(page, game) {
  await page.route("**/api/hearth", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(game) }));
  return { set: (g) => (game = g) };
}
const turnTV = (base) => fetch(base + "/api/tv/input", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"index":0}' });
const TV = '\n[[tv.inputs]]\nname = "PlayStation"\nport = 2\n';

test("a big household with many quests fits on the page, and says what it leaves out", async () => {
  const { page, remote } = await ready(pi.base);
  const game = await gameOf(pi.base);
  const many = (n, people) => ({
    ...game,
    quests: Array.from({ length: n }, (_, i) => ({ ...game.quests[i % 3], title: `Quest ${i + 1}`, done: i === 0 })),
    members: Array.from({ length: people }, (_, i) => ({ ...game.members[i % 3], id: String(i), name: `Person ${i + 1}` })),
  });
  const home = await household(page, many(5, 5));
  const look = async () => {
    await remote.press("select");
    await focusTile(page, remote, "Haku & Milo");
    await remote.press("select");
    await page.waitForSelector("#hearth.open .hh-quest");
    await page.waitForTimeout(700);
    const seen = await page.evaluate(() => {
      const note = document.querySelector("#hearth .hh-note").getBoundingClientRect();
      const rows = [...document.querySelectorAll("#hearth .hh-quest, #hearth .hh-person, #hearth .hh-lately, #hearth .hh-recap, #hearth .hh-more")].map((e) => e.getBoundingClientRect());
      return {
        fits: note.bottom <= innerHeight && rows.every((r) => r.bottom <= note.top + 1),
        quests: document.querySelectorAll("#hearth .hh-quest").length,
        people: document.querySelectorAll("#hearth .hh-person").length,
        recap: document.querySelectorAll("#hearth .hh-recap").length,
        more: [...document.querySelectorAll("#hearth .hh-more")].map((e) => e.textContent),
      };
    });
    await page.screenshot({ path: "/tmp/pidash-hearth-big.png" });
    await remote.press("back");
    return seen;
  };
  await look(); // takes up the new household
  assert.deepEqual(await look(), { fits: true, quests: 5, people: 5, recap: 3, more: [] });
  // Also in a wider font: not every system has the one PiDash asks for first.
  await page.addStyleTag({ content: '#hearth * { font-family: "DejaVu Sans", Verdana, sans-serif !important; }' });
  assert.deepEqual(await look(), { fits: true, quests: 5, people: 5, recap: 3, more: [] }, "in a wide font");
  home.set(many(14, 14));
  await look();
  const crowd = await look();
  assert.equal(crowd.fits, true, JSON.stringify(crowd));
  assert.deepEqual(crowd.more, [`and ${14 - crowd.quests} more`, `and ${14 - crowd.people} more`]);
  assert.equal(crowd.recap, 0, "last week makes room for the people");
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test("quests that finish together, while the TV shows something else, are all told once it is back", async () => {
  const own = await startPiDash(TV + HEARTH, { PIDASH_PRETEND_TV: "1" });
  try {
    const { page, remote } = await ready(own.base);
    const game = { ...(await gameOf(own.base)) };
    game.quests = game.quests.map((q) => ({ ...q, done: false }));
    const home = await household(page, game);
    const open = async () => {
      await remote.press("select");
      await focusTile(page, remote, "Haku & Milo");
      await remote.press("select");
      await page.waitForSelector("#hearth.open .hh-quest");
      await page.waitForTimeout(500);
    };
    await open();
    await remote.press("back");
    await page.evaluate(() => {
      window.told = [];
      const banner = document.querySelector(".tv-cat-banner");
      new MutationObserver(() => window.told.push(banner.textContent)).observe(banner, { childList: true });
    });
    home.set({ ...game, quests: game.quests.map((q) => ({ ...q, done: true })) });
    await open();
    await turnTV(own.base);
    await page.waitForTimeout(300);
    await page.evaluate(() => document.getElementById("hearth").click()); // closed, without a button of the TV's remote
    await page.waitForTimeout(5000);
    assert.deepEqual(await page.evaluate(() => window.told), [], "nothing is told to an empty room");
    await remote.press("back"); // the remote reaches the Pi: the TV shows it again
    await page.waitForFunction(() => window.told.length >= 3, null, { timeout: 60000 });
    assert.deepEqual((await page.evaluate(() => window.told)).map((x) => /Quest done: (.*)! Treat/.exec(x)[1]), game.quests.map((q) => q.title));
    assert.deepEqual(page.problems, []);
    await page.context().close();
  } finally {
    await own.stop();
  }
});

test("cats that stay on the screen leave it while the TV shows something else", async () => {
  const own = await startPiDash(TV + HEARTH + "cats_stay = true\n", { PIDASH_PRETEND_TV: "1" });
  try {
    const { page, remote } = await ready(own.base);
    const there = () =>
      page.waitForFunction(() => [...document.querySelectorAll("#cats .tv-cat-box")].some((b) => new DOMMatrixReadOnly(getComputedStyle(b).transform).e > 0), null, { timeout: 40000 });
    await there();
    await turnTV(own.base);
    await page.waitForFunction(() => [...document.querySelectorAll("#cats .tv-cat-box")].every((b) => new DOMMatrixReadOnly(getComputedStyle(b).transform).e < -500), null, { timeout: 40000 });
    // And nothing about them changes until the TV is back.
    const changes = await page.evaluate(async () => {
      let n = 0;
      const o = new MutationObserver((l) => (n += l.length));
      o.observe(document.getElementById("cats"), { subtree: true, attributes: true, childList: true });
      await new Promise((r) => setTimeout(r, 6000));
      o.disconnect();
      return n;
    });
    assert.equal(changes, 0, "the cats rest");
    await remote.press("back");
    await there();
    assert.deepEqual(page.problems, []);
    await page.context().close();
  } finally {
    await own.stop();
  }
});

test("starting the dashboard does not draw every picture of the cats", async () => {
  const page = await openPage(pi.base);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  await page.reload();
  await page.waitForTimeout(1500);
  const { result } = await cdp.send("Profiler.takePreciseCoverage");
  let most = -1;
  for (const script of result.filter((s) => /\.js$/.test(s.url))) {
    const scriptSource = await (await fetch(script.url)).text();
    // The function that draws one picture is the one that puts the bold line round the whole cat.
    for (const f of script.functions) {
      const { startOffset, endOffset, count } = f.ranges[0];
      if (f.functionName && /stroke-width="9"/.test(scriptSource.slice(startOffset, endOffset))) most = Math.max(most, count);
    }
  }
  assert.ok(most >= 0, "the function that draws a cat was found");
  assert.ok(most <= 8, `${most} pictures were drawn at the start`);
  await page.context().close();
});

test("the app row leaves the next event on the screen; later ones give way, whole, and come back", async () => {
  const day = (plus) => {
    const d = new Date();
    d.setDate(d.getDate() + plus);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const events = [1, 2, 3].map((n) => ({ kind: "event", date: day(n), allDay: true, title: `Event ${n}`, icon: "" }));
  // Which events are to be read, and whether everything in the column is where it belongs.
  const look = (page) =>
    page.evaluate(() => {
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      const agenda = box("agenda");
      const lines = [...document.querySelectorAll("#agenda .agenda-day, #agenda .agenda-event")].filter((e) => e.getBoundingClientRect().left < agenda.right);
      return {
        events: lines.filter((e) => e.className === "agenda-event").map((e) => e.textContent),
        onScreen: lines.every((e) => e.getBoundingClientRect().top >= 0),
        apart: lines.every((e) => e.getBoundingClientRect().bottom <= box("departures").top) && box("departures").bottom <= box("weather").top,
        clearOfRow: !document.getElementById("rail").classList.contains("open") || box("weather").bottom <= box("rail").top,
      };
    });
  // The usual screen, and one with the widest margin for a TV that cuts off its edges.
  for (const display of ['clock_position = "bottom-left"', 'clock_position = "top-right"', "safe_area = 0.1"]) {
    const own = await startPiDash(`${display}\n${HEARTH}\n[departures]\nstop = "Lake"\n`);
    try {
      const { page, remote } = await ready(own.base);
      await household(page, { ...(await gameOf(own.base)), upcoming: events });
      await page.reload();
      await page.waitForFunction(() => /Event 3/.test(document.getElementById("agenda").textContent) && !document.getElementById("departures").hidden && !document.getElementById("weather").hidden, null, { timeout: 20000 });
      await page.waitForTimeout(1000);
      const before = await look(page);
      if (!display.startsWith("safe_area")) assert.deepEqual(before.events, ["Event 1", "Event 2", "Event 3"], display);
      await remote.press("select");
      await page.waitForTimeout(700); // the row has opened
      assert.deepEqual(await look(page), { events: ["Event 1"], onScreen: true, apart: true, clearOfRow: true }, display);
      await remote.press("back");
      await page.waitForTimeout(700);
      assert.deepEqual(await look(page), before, display);
      assert.deepEqual(page.problems, []);
      await page.context().close();
    } finally {
      await own.stop();
    }
  }
});

test("Hearth's calendar shows in the agenda, in time order and without the dinners", async () => {
  const { page } = await ready(pi.base);
  const game = await gameOf(pi.base);
  const day = (plus) => {
    const d = new Date();
    d.setDate(d.getDate() + plus);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  await household(page, {
    ...game,
    upcoming: [
      { kind: "event", date: day(2), until: day(4), allDay: true, title: "Ski trip", icon: "", who: ["Sam"], away: true },
      { kind: "dinner", date: day(1), allDay: true, title: "Red lentil dal", icon: "" },
      { kind: "event", date: day(1), allDay: true, title: "Bins out", icon: "🗑️" },
    ],
  });
  await page.reload();
  await page.waitForFunction(() => /Ski trip/.test(document.getElementById("agenda").textContent), null, { timeout: 20000 });
  const text = await page.evaluate(() => document.getElementById("agenda").textContent);
  assert.match(text, /Bins out.*Ski trip \(Sam\)/s);
  assert.doesNotMatch(text, /lentil/);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test("connecting Hearth says so only once the app has sent its key, not when the Pi restarts", async () => {
  const page = await openPage(pi.base, "/settings");
  const real = await (await fetch(pi.base + "/api/settings")).json();
  assert.match(real.hearth.keyMark, /^[0-9a-f]{8}$/);
  // The Pi as the page sees it: there, away, or with another key.
  let mark = real.hearth.keyMark;
  let away = false;
  let asked = 0;
  await page.route("**/api/settings", (route) => {
    asked++;
    return away ? route.abort() : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...real, hearth: { ...real.hearth, keyMark: mark } }) });
  });
  await page.route("**/api/hearth/pair", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ at: "http://pi", code: ["101", "010", "101"], minutes: 10 }) }));
  const polls = async (n) => {
    const from = asked;
    while (asked < from + n) await page.waitForTimeout(100);
  };
  const note = () => page.evaluate(() => document.getElementById("he-pair-note").textContent);
  await page.evaluate(() => document.getElementById("he-pair-show").click());
  await page.waitForFunction(() => /works for 10 minutes/.test(document.getElementById("he-pair-note").textContent));
  await polls(2);
  away = true;
  await polls(2);
  away = false;
  await polls(3);
  assert.match(await note(), /works for 10 minutes/, "a restart alone is not a connection");
  // The same Hearth connected again: only the key is another one.
  mark = "0badc0de";
  await page.waitForFunction(() => /^Connected/.test(document.getElementById("he-pair-note").textContent), null, { timeout: 8000 });
  await page.context().close();
});

test("a list of photos that could not be fetched is asked for again", async () => {
  const page = await openPage(pi.base, "/api/config");
  let asked = 0;
  await page.route("**/api/photos/playlist*", (route) => (++asked <= 2 ? route.fulfill({ status: 503, body: "busy" }) : route.continue()));
  await page.goto(pi.base);
  await page.waitForFunction(() => document.getElementById("backdrop").classList.contains("has-photo"), null, { timeout: 60000 });
  assert.ok(asked >= 3, `asked ${asked} times`);
  await page.context().close();
});
