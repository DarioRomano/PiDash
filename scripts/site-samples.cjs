// Sample pictures and films for the project page: its screenshots
// (site-shots.cjs) and the dashboard to try on it (site-demo.cjs).
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

/** A folder of pictures to show behind the clock: drawn for the purpose, see sample_photos.py. */
function samplePhotos() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pidash-samples-"));
  execFileSync("python3", [path.join(__dirname, "sample_photos.py"), dir], { stdio: "inherit" });
  return dir;
}

/** Films and folders for the Videos page: names with nothing in them, and
 *  beside each film a picture under its name, which is its cover. */
function sampleFilms(photos) {
  const films = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pidash-films-")), "Videos"); // the page is headed by the folder's name
  fs.mkdirSync(films);
  const samples = fs
    .readdirSync(photos, { recursive: true })
    .filter((f) => /\.jpe?g$/i.test(f))
    .sort()
    .map((f) => path.join(photos, f));
  [["Big Buck Bunny.mkv", 1.4], ["Elephants Dream.mkv", 0.9], ["Sintel.mkv", 2.1], ["Spring.mkv", 0.6], ["Tears of Steel.mkv", 3.2], ["The Daily Dweebs.mp4", 0.2]].forEach(([name, gb], i) => {
    fs.closeSync(fs.openSync(path.join(films, name), "w"));
    fs.truncateSync(path.join(films, name), Math.round(gb * 2 ** 30));
    fs.copyFileSync(samples[(i * 5 + 2) % samples.length], path.join(films, name.replace(/\.\w+$/, ".jpg")));
  });
  for (const folder of ["Concerts", "Holidays 2024"]) fs.mkdirSync(path.join(films, folder));
  return films;
}

/**
 * From here on it is this hour of the day, for PiDash and for the browser it
 * is shown in (both have to be started after): the time zone becomes the one
 * where it is that hour now.
 */
function atHour(hour) {
  let ahead = (hour - new Date().getUTCHours() + 24) % 24;
  if (ahead > 11) ahead -= 24; // so far and no farther: the sample photos, taken at noon, keep their day
  process.env.TZ = `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`;
}

/** Today, or a day after it, as Hearth writes it. */
function day(plus = 0) {
  const d = new Date();
  d.setDate(d.getDate() + plus);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** What is on in the pretend household's calendar in Hearth. */
function upcoming() {
  const event = (plus, title, icon, more) => ({ kind: "event", date: day(plus), allDay: true, title, icon, ...more });
  return [event(0, "Paper collection", ""), event(1, "Lou's birthday", ""), event(3, "Ski trip", "", { until: day(5), who: ["Sam"], away: true })];
}

module.exports = { samplePhotos, sampleFilms, atHour, day, upcoming };
