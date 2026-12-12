// Haku and Milo on the dashboard never cover anything: not the clock, the
// date, the weather or a notice. They may sit on top of it, lie beside it,
// or climb over it. Every scene is played and the cats are watched closely.
//
// Run with: make e2e
const nodeTest = require("node:test");
const { before, after } = nodeTest;
const test = (name, fn) => nodeTest.test(name, { timeout: 400_000 }, fn);
const assert = require("node:assert/strict");
const { startPiDash, openPage, closeBrowser } = require("./harness.cjs");

let pi;
before(async () => {
  pi = await startPiDash('\n[hearth]\nurl = "http://127.0.0.1:1"\nkey = "hd_e2e0123456789abcdef"\n');
});
after(async () => {
  await closeBrowser();
  await pi.stop();
});

// In the page: what the cats cover right now, if anything. Text counts by the
// middle of its line (where the letters are); pictures by their whole box.
// A cat counts by its drawn pixels, a bubble by its box.
function coverage() {
  const vw = innerWidth, vh = innerHeight;
  const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  const info = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const p = n.parentElement;
    if (!n.textContent.trim() || !p || p.closest("#backdrop, #cats, script, style")) continue;
    if (!p.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    range.selectNodeContents(n);
    for (const r of range.getClientRects())
      if (r.width && r.height && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw)
        info.push({ what: n.textContent.trim().slice(0, 24), l: r.left, r: r.right, t: r.top + r.height * 0.25, b: r.bottom - r.height * 0.2 });
  }
  for (const e of document.querySelectorAll("img, svg")) {
    if (e.closest("#backdrop, #cats") || e.parentElement.closest("svg")) continue;
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const r = e.getBoundingClientRect();
    if (r.width && r.height) info.push({ what: e.tagName, l: r.left, r: r.right, t: r.top, b: r.bottom });
  }
  const cats = [];
  const c = document.createElement("canvas");
  const g = c.getContext("2d", { willReadFrequently: true });
  for (const box of document.querySelectorAll("#cats:is(.playing, .resident):not(.shy) .tv-cat-box")) {
    if (getComputedStyle(box).opacity === "0") continue;
    const img = box.querySelector("img");
    const r = img.getBoundingClientRect();
    if (r.right < 0 || r.left > vw) continue;
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, x1 = -1, y0 = c.height, y1 = -1;
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++)
        if (px[(y * c.width + x) * 4 + 3] > 40) [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
    if (x1 < 0) continue;
    const k = r.width / c.width;
    const flip = getComputedStyle(img).scale.startsWith("-1");
    const [a, b] = flip ? [c.width - 1 - x1, c.width - 1 - x0] : [x0, x1];
    cats.push({ who: img.className, l: r.left + a * k, r: r.left + (b + 1) * k, t: r.top + y0 * k, b: r.top + (y1 + 1) * k });
    const bubble = box.querySelector(".tv-bubble.shown");
    if (bubble) {
      const q = bubble.getBoundingClientRect();
      cats.push({ who: "bubble " + bubble.textContent, l: q.left, r: q.right, t: q.top, b: q.bottom });
    }
  }
  const out = [];
  for (const cat of cats) for (const i of info) if (hit(cat, i)) {
    const at = (b) => [b.l, b.t, b.r, b.b].map(Math.round).join(",");
    out.push(`${cat.who} (${at(cat)}) covers "${i.what}" (${at(i)})`);
  }
  return { out, cats: cats.length };
}

async function watch(page, start, arg, shot) {
  await page.evaluate(start, arg);
  await page.waitForFunction(() => document.getElementById("cats").classList.contains("playing"), null, { timeout: 5000 });
  const problems = new Set();
  let seen = 0, shy = false;
  const trail = [];
  while (await page.evaluate(() => document.getElementById("cats").classList.contains("playing"))) {
    const { out, cats } = await page.evaluate(coverage);
    out.forEach((p) => problems.add(p));
    if (out.length) trail.push(await page.evaluate(() => [...document.querySelectorAll("#cats .tv-cat-box")].map((b) => b.style.transform + " " + b.querySelector("img").src.length).join(" | ")));
    seen = Math.max(seen, cats);
    if (shot && (await page.evaluate(() => !!document.querySelector("#cats .tv-bubble.shown")))) {
      await page.screenshot({ path: shot });
      shot = null;
    }
    shy ||= await page.evaluate(() => document.getElementById("cats").classList.contains("shy"));
    await page.waitForTimeout(120);
  }
  return { problems: [...problems], seen, shy, trail };
}

test("the cats climb over, sit on and lie beside things, but never cover them", async () => {
  const page = await openPage(pi.base);
  await page.waitForFunction(() => document.getElementById("backdrop").classList.contains("has-photo"), null, { timeout: 20000 });
  await page.waitForFunction(() => document.getElementById("cats").classList.contains("on"), null, { timeout: 10000 });
  await page.waitForTimeout(1500);
  const kinds = process.env.CATS_SCENES?.split(",") ?? ["zoom", "chase", "theft", "climb", "stroll", "cuddle"];
  for (const kind of kinds) {
    const shot = ["climb", "cuddle", "theft"].includes(kind) ? `/tmp/pidash-cats-${kind}.png` : null;
    const r = await watch(page, (k) => window.dispatchEvent(new CustomEvent("pidash:cats", { detail: k })), kind, shot);
    if (r.problems.length) console.log(kind, r.problems, r.trail);
    assert.deepEqual(r.problems, [], `${kind}: the cats covered something`);
    assert.ok(r.seen > 0, `${kind}: the cats showed up`);
    assert.equal(r.shy, false, `${kind}: the cats had to slip away`);
  }
  // A right answer in the quiz: Milo finds a free spot to say so.
  const r = await watch(page, () => window.dispatchEvent(new CustomEvent("pidash:quiz-right", { detail: "q" })));
  assert.deepEqual(r.problems, []);
  assert.deepEqual(page.problems, []);
});

test("cats that stay on the screen settle down, keep clear of everything and come back after a scene", async () => {
  const home = await startPiDash('\n[hearth]\nurl = "http://127.0.0.1:1"\nkey = "hd_e2e0123456789abcdef"\ncats_stay = true\n');
  try {
    const page = await openPage(home.base);
    await page.waitForFunction(() => document.getElementById("backdrop").classList.contains("has-photo"), null, { timeout: 20000 });
    await page.waitForFunction(() => document.getElementById("cats").classList.contains("resident"), null, { timeout: 10000 });
    // Both come in and lie down somewhere, without a scene.
    const settled = () => page.evaluate(() => [...document.querySelectorAll("#cats .tv-cat-box")].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.right > 0 && r.left < innerWidth;
    }).length);
    for (let i = 0; i < 120 && (await settled()) < 2; i++) await page.waitForTimeout(250);
    assert.equal(await settled(), 2, "both cats came onto the screen");
    const problems = new Set();
    for (let i = 0; i < 60; i++) {
      (await page.evaluate(coverage)).out.forEach((p) => problems.add(p));
      await page.waitForTimeout(250);
    }
    await page.screenshot({ path: "/tmp/pidash-cats-stay.png" });
    assert.deepEqual([...problems], [], "resting cats covered something");
    // A scene: they wander off for it, and come back after.
    const r = await watch(page, (k) => window.dispatchEvent(new CustomEvent("pidash:cats", { detail: k })), "chase");
    assert.deepEqual(r.problems, [], "the chase covered something");
    for (let i = 0; i < 120 && (await settled()) < 2; i++) await page.waitForTimeout(250);
    assert.equal(await settled(), 2, "both cats came back after the scene");
    assert.deepEqual(page.problems, []);
  } finally {
    await home.stop();
  }
});
