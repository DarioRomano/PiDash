// The project page (site/): the dashboard on it, driven by the remote drawn
// beside it. The page is served from a folder below the root, as GitHub Pages
// does, and nothing but its files is there: no Pi answers.
//
// Run with: make e2e
const nodeTest = require("node:test");
const { before, after } = nodeTest;
const test = (name, fn) => nodeTest.test(name, { timeout: 60_000 }, fn);
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { openPage, closeBrowser } = require("./harness.cjs");

const SITE = path.join(__dirname, "..", "..", "site");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };

let server;
let base;
const missing = [];
before(async () => {
  server = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url.split("?")[0]).replace(/\/$/, "/index.html");
    const file = path.join(SITE, name.replace(/^\/PiDash\//, ""));
    if (req.method !== "GET" || !name.startsWith("/PiDash/") || !file.startsWith(SITE) || !fs.existsSync(file)) {
      missing.push(`${req.method} ${req.url}`);
      return res.writeHead(404).end();
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await closeBrowser();
  await new Promise((r) => server.close(r));
});

test("the dashboard on the project page works with the remote beside it", async () => {
  const page = await openPage(base, "/PiDash/");
  await page.waitForSelector("#screen iframe.ready", { timeout: 20000 });
  const demo = page.frames().find((f) => f.url().includes("/demo/"));
  const press = async (button) => {
    await page.click(`[data-press="${button}"]`);
    await page.waitForTimeout(150);
  };
  const tile = () => demo.evaluate(() => document.querySelector(".tile.focused .tile-label")?.textContent);
  const goTo = async (label) => {
    for (let i = 0; i < 15 && (await tile()) !== label; i++) await press("right");
    assert.equal(await tile(), label);
  };

  assert.equal(await demo.evaluate(() => document.getElementById("hm").textContent.slice(0, 3)), "08:", "it is always morning");
  await press("select");
  await goTo("Netflix");
  await press("select");
  await demo.waitForFunction(() => /Netflix would open now/.test(document.getElementById("toast").textContent));

  // Its pages, each with what was recorded.
  await goTo("Videos");
  await press("select");
  await demo.waitForFunction(() => document.querySelectorAll("#grid-page .card").length >= 8);
  await demo.waitForFunction(() => [...document.querySelectorAll("#grid-page .card-art img")].every((i) => i.complete && i.naturalWidth > 0));
  await press("back");
  await press("select");
  await goTo("Haku & Milo");
  await press("select");
  await demo.waitForSelector("#hearth.open .hh-quest");
  await press("back");

  // The settings are a picture; any button leads back to the dashboard.
  await press("select");
  await goTo("Settings");
  await press("select");
  await page.waitForFunction(() => document.querySelector("#screen iframe").contentWindow.location.pathname.endsWith("/settings.html"));
  await page.waitForTimeout(300);
  await press("back");
  await page.waitForFunction(() => document.querySelector("#screen iframe").contentDocument.getElementById("backdrop")?.classList.contains("has-photo"));

  assert.deepEqual(missing, [], "everything it asks for is there");
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test("the looks can be tried on", async () => {
  const page = await openPage(base, "/PiDash/");
  await page.waitForSelector("#screen iframe.ready", { timeout: 20000 });
  const demo = page.frames().find((f) => f.url().includes("/demo/"));
  const look = () => demo.evaluate(() => document.getElementById("stage").dataset.look);
  assert.equal(await look(), "full");
  // Also with a page open over the dashboard: it is closed, for the look to be seen.
  await page.click('[data-press="select"]');
  await page.waitForTimeout(300);
  await page.click('[data-press="select"]');
  await demo.waitForFunction(() => document.getElementById("stage").classList.contains("panel-open"));
  for (const [name, label] of [["framed", "Framed"], ["line", "On one line"], ["full", "Classic"]]) {
    await page.click(`#looks label:has-text("${label}")`);
    await demo.waitForFunction((name) => document.getElementById("stage").dataset.look === name, name);
    assert.equal(await demo.evaluate(() => document.getElementById("stage").matches(".panel-open, .rail-open")), false);
  }
  // Their typeface is there too.
  await page.click('#looks label:has-text("Framed")');
  await demo.waitForFunction(() => [...document.fonts].some((f) => /Bricolage/.test(f.family) && f.status === "loaded"));
  assert.deepEqual(missing, []);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test("the arrow keys drive it only while the remote is in use", async () => {
  const page = await openPage(base, "/PiDash/");
  await page.waitForSelector("#screen iframe.ready", { timeout: 20000 });
  const demo = page.frames().find((f) => f.url().includes("/demo/"));
  const open = () => demo.evaluate(() => document.getElementById("stage").classList.contains("rail-open"));

  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => scrollY > 0, null, { timeout: 5000 });
  await page.click("#screen"); // a click on the TV is OK
  await demo.waitForFunction(() => document.getElementById("stage").classList.contains("rail-open"));
  const at = () => demo.evaluate(() => [...document.querySelectorAll(".tile")].findIndex((t) => t.classList.contains("focused")));
  const first = await at();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(200);
  assert.equal(await at(), first + 1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  assert.equal(await open(), false);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test("the cats come down when the view leaves only the photo", async () => {
  const page = await openPage(base, "/PiDash/");
  await page.waitForSelector("#screen iframe.ready", { timeout: 20000 });
  const demo = page.frames().find((f) => f.url().includes("/demo/"));
  // Where each cat's feet are, of those on the screen.
  const feet = () => demo.evaluate(() => [...document.querySelectorAll("#cats .tv-cat-box")].map((b) => b.getBoundingClientRect()).filter((r) => r.right > 0 && r.left < innerWidth).map((r) => r.bottom));
  for (let i = 0; i < 100 && (await feet()).length < 2; i++) await page.waitForTimeout(200);
  // A press reaches the dashboard as a message, a moment after the click.
  for (const view of ["all", "photo"]) {
    await page.click('[data-press="down"]');
    await demo.waitForFunction((view) => document.getElementById("stage").dataset.view === view, view, { timeout: 5000 });
  }
  await page.waitForTimeout(2500);
  const down = await feet();
  assert.equal(down.length, 2);
  for (const y of down) assert.ok(y > 1000, `a cat hangs at ${y}`);
  // They stay while the app row is open.
  await page.click('[data-press="select"]');
  await page.waitForTimeout(2000);
  assert.equal((await feet()).length, 2);
  assert.deepEqual(missing, []);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});
