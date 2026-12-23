// The remote on the page, and copying the command.

// --- The TV to try -------------------------------------------------------------
// The dashboard (demo/) is laid over its picture once the page has loaded, and
// the picture stays until the dashboard has something to show. It takes no
// clicks or keys itself: like on a TV, everything goes through the remote.
const screen = document.getElementById("screen");
const remote = document.getElementById("remote");
const ok = remote.querySelector(".ok");
let demo = null;
let ready = false;
let waiting = []; // pressed before the dashboard was there

function load() {
  if (demo) return;
  demo = document.createElement("iframe");
  demo.src = "demo/index.html";
  demo.title = "PiDash demo";
  demo.tabIndex = -1;
  demo.inert = true;
  demo.setAttribute("aria-hidden", "true"); // the picture under it says what this is
  screen.append(demo);
  // The dashboard is made for 1920 by 1080 and shown at the size of the TV here.
  new ResizeObserver(() => demo.style.setProperty("--scale", screen.querySelector("img").clientWidth / 1920)).observe(screen);
}

function press(button) {
  load();
  remote.classList.add("used");
  if (ready) demo.contentWindow.postMessage({ pidashButton: button }, location.origin);
  else waiting.push(button);
}

addEventListener("message", (e) => {
  if (e.origin !== location.origin || e.source !== demo?.contentWindow || !e.data?.pidashReady) return;
  ready = true;
  if (look() !== "full") show(look()); // also when it comes back from its settings
  demo.classList.add("ready");
  for (const button of waiting) press(button);
  waiting = [];
});

remote.addEventListener("click", (e) => {
  const button = e.target.closest("[data-press]");
  if (button) press(button.dataset.press);
});
// A click on the TV is OK, as it is on the real one.
screen.addEventListener("click", () => {
  ok.focus({ preventScroll: true });
  press("select");
});

// The look of the dashboard, chosen under the TV; on the real one, in the settings.
const looks = document.getElementById("looks");
const look = () => looks.querySelector(":checked").value;
const show = (name) => demo.contentWindow.postMessage({ pidashLook: name }, location.origin);
looks.addEventListener("change", () => {
  load();
  if (ready) show(look());
});

// With the remote in use, the keyboard is one too. Enter and Space press the
// button that has the focus, so after an arrow key that is OK.
const KEYS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Escape: "back", Backspace: "back" };
remote.addEventListener("keydown", (e) => {
  const button = KEYS[e.key];
  if (!button || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  if (e.repeat) return;
  ok.focus({ preventScroll: true });
  const drawn = remote.querySelector(`[data-press="${button}"]`);
  drawn.classList.add("down");
  setTimeout(() => drawn.classList.remove("down"), 150);
  press(button);
});

// Not on a connection that asks to be spared: there the first press loads it.
if (!navigator.connection?.saveData) {
  if (document.readyState === "complete") load();
  else addEventListener("load", load);
}

// --- The command to install --------------------------------------------------------
const copy = document.getElementById("copy");
copy.addEventListener("click", async () => {
  const command = document.getElementById("cmd");
  try {
    await navigator.clipboard.writeText(command.textContent);
    copy.textContent = "Copied";
  } catch {
    // No clipboard here: select the command so that it can be copied by hand.
    getSelection().selectAllChildren(command);
    copy.textContent = "Selected";
  }
  setTimeout(() => (copy.textContent = "Copy"), 2000);
});
