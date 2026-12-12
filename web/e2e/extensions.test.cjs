// A website app loads the browser extensions that were put into its folder.
//
// PiDash only names those folders to the browser when it starts the app.
// This checks, in a real browser, that the way it names them works: an
// extension from a folder is loaded and acts on the pages it is made for.
// Nothing leaves this machine: every request is answered here.
const nodeTest = require("node:test");
// Each test fails by name after three minutes, rather than holding up the whole run.
const test = (name, fn) => nodeTest.test(name, { timeout: 180_000 }, fn);
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("a browser extension from a folder is loaded, and acts only where it says it does", async () => {
  const { chromium } = require("playwright");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pidash-ext-"));
  const extension = path.join(dir, "extensions", "videos", "marker");
  fs.mkdirSync(extension, { recursive: true });
  fs.writeFileSync(
    path.join(extension, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "Marker",
      version: "1.0",
      content_scripts: [{ matches: ["*://videos.example/tv*"], js: ["mark.js"], run_at: "document_start", world: "MAIN" }],
    }),
  );
  fs.writeFileSync(path.join(extension, "mark.js"), "window.markedByTheExtension = true;");
  const browser = await chromium.launchPersistentContext(path.join(dir, "profile"), {
    channel: "chromium",
    // As PiDash starts an app's browser when its folder holds an extension.
    args: [`--load-extension=${extension}`, `--disable-extensions-except=${extension}`, "--disable-features=TranslateUI,Translate,DisableLoadExtensionCommandLineSwitch"],
  });
  try {
    let asked = 0;
    await browser.route("**/*", (route) => {
      asked++;
      return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>stand-in</title><script>window.sawItAtStart = window.markedByTheExtension === true;</script>" });
    });
    const tab = await browser.newPage();
    const seen = async (address) => {
      await tab.goto(address);
      return tab.evaluate(() => [window.markedByTheExtension === true, window.sawItAtStart]);
    };
    assert.deepEqual(await seen("https://videos.example/tv"), [true, true], "loaded before the page's own scripts ran");
    assert.deepEqual(await seen("https://videos.example/other"), [false, false], "not on pages it is not made for");
    assert.deepEqual(await seen("https://elsewhere.example/tv"), [false, false]);
    assert.ok(asked >= 3, "the pages came from the stand-in");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// PiDash's own extension: Esc pressed three times quickly, or held, inside a
// website app asks PiDash to close it. That is how Esc typed through a remote
// desktop (Raspberry Pi Connect) still leaves an app.
test("Esc pressed three times, or held, inside a website app takes the TV back to the dashboard", async () => {
  const { chromium } = require("playwright");
  const { execFileSync } = require("node:child_process");
  const http = require("node:http");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pidash-leave-"));
  // A stand-in PiDash that notes when it is asked to close the app.
  let stops = 0;
  const pidash = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/api/apps/stop") stops++;
    res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
  });
  await new Promise((r) => pidash.listen(0, "127.0.0.1", r));
  const port = pidash.address().port;
  // The extension as PiDash writes it, for this stand-in's address.
  execFileSync("go", ["test", "./internal/apps/", "-run", "^TestChromiumAppsLeaveWithEsc$", "-count=1"], {
    cwd: path.join(__dirname, "..", ".."),
    env: { ...process.env, PIDASH_LEAVE_OUT: dir },
  });
  const ext = path.join(dir, "pidash-leave");
  const bg = path.join(ext, "background.js");
  fs.writeFileSync(bg, fs.readFileSync(bg, "utf8").replaceAll("127.0.0.1:8080", `127.0.0.1:${port}`));
  const mf = path.join(ext, "manifest.json");
  fs.writeFileSync(mf, fs.readFileSync(mf, "utf8").replaceAll("127.0.0.1:8080", `127.0.0.1:${port}`));
  const browser = await chromium.launchPersistentContext(path.join(dir, "profile"), {
    channel: "chromium",
    args: [`--load-extension=${ext}`, `--disable-extensions-except=${ext}`, "--disable-features=TranslateUI,Translate,DisableLoadExtensionCommandLineSwitch"],
  });
  try {
    await browser.route("https://music.example/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>stand-in</title><input autofocus>" }),
    );
    const tab = await browser.newPage();
    await tab.goto("https://music.example/");
    const waitFor = async (n) => {
      for (let i = 0; i < 50 && stops < n; i++) await tab.waitForTimeout(100);
      return stops;
    };
    // Twice is still the app's own Esc.
    await tab.keyboard.press("Escape");
    await tab.keyboard.press("Escape");
    await tab.waitForTimeout(1600);
    assert.equal(stops, 0, "two presses are left to the app");
    // Three in a row leave.
    for (let i = 0; i < 3; i++) await tab.keyboard.press("Escape");
    assert.equal(await waitFor(1), 1, "three quick presses closed the app");
    // Held: the keyboard repeats the key until it is let go.
    await tab.waitForTimeout(3100);
    await tab.evaluate(async () => {
      const key = (type, repeat) => dispatchEvent(new KeyboardEvent(type, { key: "Escape", repeat, bubbles: true }));
      key("keydown", false);
      for (let t = 0; t < 2300; t += 100) {
        await new Promise((r) => setTimeout(r, 100));
        key("keydown", true);
      }
      key("keyup", false);
    });
    assert.equal(await waitFor(2), 2, "holding Esc closed the app");
  } finally {
    await browser.close();
    pidash.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
