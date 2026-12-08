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
