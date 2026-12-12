package apps

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/DarioRomano/PiDash/internal/config"
)

// uBlock Origin, as published on addons.mozilla.org. The "latest" address
// always serves the current signed release.
const uBlockID = "uBlock0@raymondhill.net"

// UBlockURL is where the ad blocker is downloaded from (a variable for tests).
var UBlockURL = "https://addons.mozilla.org/firefox/downloads/latest/ublock-origin/latest.xpi"

// WebLaunch is the prepared command for a web app.
type WebLaunch struct {
	Argv []string
	Env  []string
}

// PrepareWebApp builds the browser command for an app defined by a URL.
//
// Every web app gets its own browser profile under dataDir/profiles/<id>, so
// its logins and settings are separate from your normal browser and from the
// other apps, and survive restarts.
func PrepareWebApp(app config.App, dataDir string, env []string, log *slog.Logger) (WebLaunch, error) {
	if app.URL == "" {
		return WebLaunch{}, errors.New("not a web app")
	}
	profile := filepath.Join(dataDir, "profiles", app.ID)
	if err := os.MkdirAll(profile, 0o700); err != nil {
		return WebLaunch{}, err
	}
	wayland := envValue(env, "WAYLAND_DISPLAY") != ""

	// Browser extensions put into the app's folder are loaded with it. They
	// are folders as Chromium loads them, so such an app runs in Chromium,
	// whatever browser it names.
	extensions := ExtensionsOf(dataDir, app.ID)
	if len(extensions) > 0 {
		if app.Browser != config.BrowserChromium {
			log.Info("this app has browser extensions in its folder, so it runs in Chromium", "app", app.ID)
		}
		app.Browser = config.BrowserChromium
	}

	switch app.Browser {
	case config.BrowserFirefox:
		bin, err := findBinary("firefox", "firefox-esr")
		if err != nil {
			return WebLaunch{}, fmt.Errorf("Firefox is not installed (sudo apt install firefox): %w", err)
		}
		if err := os.WriteFile(filepath.Join(profile, "user.js"), []byte(firefoxPrefs(app)), 0o600); err != nil {
			return WebLaunch{}, err
		}
		if app.AdBlock {
			// Not fatal: without network the app still opens, just without the blocker.
			if err := ensureUBlock(profile); err != nil {
				log.Warn("could not install uBlock Origin; continuing without it", "app", app.ID, "err", err)
			}
		}
		if wayland {
			env = append(env, "MOZ_ENABLE_WAYLAND=1")
		}
		return WebLaunch{
			// --name is what the window is called on Wayland, --class on X11.
			Argv: []string{bin, "--kiosk", "--no-remote", "--profile", profile, "--name", "pidash-" + app.ID, "--class", "pidash-" + app.ID, app.URL},
			Env:  env,
		}, nil

	case config.BrowserChromium:
		bin, err := ChromiumBinary()
		if err != nil {
			return WebLaunch{}, fmt.Errorf("neither Chromium nor Google Chrome is installed (sudo apt install chromium): %w", err)
		}
		if isSnap(bin) {
			// A snap is kept out of hidden folders such as ~/.local: the
			// app's profile goes where the snap is allowed to write.
			if home, err := os.UserHomeDir(); err == nil {
				profile = filepath.Join(home, "snap", "chromium", "common", "pidash", app.ID)
				if err := os.MkdirAll(profile, 0o700); err != nil {
					return WebLaunch{}, err
				}
			}
			if len(extensions) > 0 {
				log.Warn("this Chromium is a snap, which cannot read the folder with the app's browser extensions; they are not loaded", "app", app.ID)
				extensions = nil
			}
		}
		clearChromiumCrashFlag(profile)
		// PiDash's own: Esc leaves the app even when typed through a remote
		// desktop. Next to the profile, where even a snap may read it.
		if leave, err := writeLeaveExtension(filepath.Dir(profile), Leave); err != nil {
			log.Warn("could not set up leaving with Esc from inside the browser", "app", app.ID, "err", err)
		} else if leave != "" {
			extensions = append(extensions, leave)
		}
		platform := "x11"
		if wayland {
			platform = "wayland"
		}
		argv := []string{bin,
			"--kiosk",
			"--ozone-platform=" + platform,
			"--user-data-dir=" + profile,
			"--class=pidash-" + app.ID,
			"--no-first-run",
			"--no-default-browser-check",
			"--password-store=basic",
			"--noerrdialogs",
			"--disable-infobars",
			"--disable-session-crashed-bubble",
			"--hide-crash-restore-bubble",
			"--autoplay-policy=no-user-gesture-required",
		}
		features := "TranslateUI,Translate"
		if len(extensions) > 0 {
			// Newer versions want to be told that loading an extension from
			// a folder is meant.
			features += ",DisableLoadExtensionCommandLineSwitch"
			argv = append(argv, "--load-extension="+strings.Join(extensions, ","))
		}
		argv = append(argv, "--disable-features="+features)
		if app.UserAgent != "" {
			argv = append(argv, "--user-agent="+app.UserAgent)
		}
		if app.Zoom > 0 && app.Zoom != 1 {
			// Everything is drawn larger, as on a screen with bigger pixels.
			argv = append(argv, "--force-device-scale-factor="+strconv.FormatFloat(app.Zoom, 'f', 2, 64))
		}
		if app.Arrows {
			// A site made for a mouse: the arrows go from one link or button
			// to the nearest in their direction, and OK presses it. A site
			// that uses the arrows itself keeps them.
			argv = append(argv, "--enable-spatial-navigation")
		}
		return WebLaunch{Argv: append(argv, app.URL), Env: env}, nil
	}
	return WebLaunch{}, fmt.Errorf("unknown browser %q", app.Browser)
}

// ExtensionsDir is where browser extensions for an app are put: each in a
// folder of its own, unpacked, the way Chromium loads them.
func ExtensionsDir(dataDir, appID string) string {
	return filepath.Join(dataDir, "extensions", appID)
}

// ExtensionsOf returns the browser extensions in an app's folder: every
// folder in it that has a manifest.json. A folder's name must do without
// commas, which separate the folders where the browser is told of them.
func ExtensionsOf(dataDir, appID string) []string {
	dir := ExtensionsDir(dataDir, appID)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range entries {
		folder := filepath.Join(dir, e.Name())
		if strings.ContainsAny(folder, ",\n") || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		if fi, err := os.Stat(filepath.Join(folder, "manifest.json")); err == nil && !fi.IsDir() {
			out = append(out, folder)
		}
	}
	sort.Strings(out)
	return out
}

// firefoxPrefs returns the profile's user.js. It is rewritten on every launch,
// so changes in config.toml always take effect.
func firefoxPrefs(app config.App) string {
	var b strings.Builder
	b.WriteString("// Written by PiDash on every launch of this app. Edits here are overwritten.\n")
	pref := func(name string, value any) {
		var v string
		switch x := value.(type) {
		case string:
			v = strconv.Quote(x)
		default:
			v = fmt.Sprint(x)
		}
		fmt.Fprintf(&b, "user_pref(%q, %s);\n", name, v)
	}
	// Start straight into the page: no welcome screens, prompts or restored sessions.
	pref("browser.aboutwelcome.enabled", false)
	pref("browser.startup.homepage_override.mstone", "ignore")
	pref("startup.homepage_welcome_url", "")
	pref("startup.homepage_welcome_url.additional", "")
	pref("browser.shell.checkDefaultBrowser", false)
	pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true)
	pref("browser.sessionstore.resume_from_crash", false)
	pref("toolkit.startup.max_resumed_crashes", -1)
	pref("browser.tabs.warnOnClose", false)
	pref("browser.translations.automaticallyPopup", false)
	// Size: -1.0 is "as the screen says"; a zoom draws everything that much larger.
	scale := "-1.0"
	if app.Zoom > 0 && app.Zoom != 1 {
		scale = strconv.FormatFloat(app.Zoom, 'f', 2, 64)
	}
	pref("layout.css.devPixelsPerPx", scale)
	// Video: play without a click, allow DRM, no "is now fullscreen" banner.
	pref("media.autoplay.default", 0)
	pref("media.autoplay.blocking_policy", 0)
	pref("media.eme.enabled", true)
	pref("full-screen-api.warning.timeout", 0)
	// Empty means "use Firefox's own"; written explicitly so removing
	// user_agent from the config also removes the override.
	pref("general.useragent.override", app.UserAgent)
	if app.AdBlock {
		// Enable the add-on placed in this profile's extensions folder without
		// asking, and look for it on every start.
		pref("extensions.autoDisableScopes", 0)
		pref("extensions.startupScanScopes", 1)
		pref("extensions.update.enabled", true)
	}
	return b.String()
}

// ensureUBlock downloads uBlock Origin into the profile once. Firefox keeps it
// up to date by itself afterwards.
func ensureUBlock(profile string) error {
	dir := filepath.Join(profile, "extensions")
	dst := filepath.Join(dir, uBlockID+".xpi")
	if fi, err := os.Stat(dst); err == nil && fi.Size() > 0 {
		return nil
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Get(UBlockURL)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("download: %s", resp.Status)
	}
	const maxSize = 32 << 20
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxSize+1))
	if err != nil {
		return err
	}
	// An .xpi is a zip archive; refuse error pages and truncated downloads.
	if len(data) > maxSize || !bytes.HasPrefix(data, []byte("PK\x03\x04")) {
		return errors.New("download: not a valid add-on file")
	}
	tmp := dst + ".part"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, dst)
}

// clearChromiumCrashFlag prevents the "restore pages?" bubble after the app
// was stopped from the dashboard or the Pi lost power.
func clearChromiumCrashFlag(profile string) {
	prefs := filepath.Join(profile, "Default", "Preferences")
	data, err := os.ReadFile(prefs)
	if err != nil {
		return
	}
	fixed := bytes.ReplaceAll(data, []byte(`"exit_type":"Crashed"`), []byte(`"exit_type":"Normal"`))
	fixed = bytes.ReplaceAll(fixed, []byte(`"exited_cleanly":false`), []byte(`"exited_cleanly":true`))
	if !bytes.Equal(fixed, data) {
		_ = os.WriteFile(prefs, fixed, 0o600)
	}
}

// chromiumNames are the browsers of Chromium's kind, as their programs are
// called: Chromium itself, as Raspberry Pi OS and Debian have it, and Google
// Chrome, which a PC may have instead.
var chromiumNames = []string{"chromium", "chromium-browser", "google-chrome-stable", "google-chrome"}

// ChromiumBinary finds the browser that shows website apps. On a PC, Google
// Chrome is taken first where it is installed: it brings the module that
// Netflix and other paid services ask for, which Chromium there lacks (on a
// Raspberry Pi, Chromium has it). A Chromium that is a "snap", as on
// Ubuntu, comes last: it is kept from reading the folders PiDash keeps the
// apps' profiles in.
func ChromiumBinary() (string, error) {
	names := chromiumNames
	if runtime.GOARCH == "amd64" {
		names = []string{"google-chrome-stable", "google-chrome", "chromium", "chromium-browser"}
	}
	snap := ""
	var firstErr error
	for _, n := range names {
		p, err := exec.LookPath(n)
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		if isSnap(p) {
			if snap == "" {
				snap = p
			}
			continue
		}
		return p, nil
	}
	if snap != "" {
		return snap, nil
	}
	return "", firstErr
}

// isSnap reports whether a program is a "snap": a link into /snap, or the
// small script that Ubuntu puts in a program's place to start its snap.
func isSnap(path string) bool {
	if real, err := filepath.EvalSymlinks(path); err == nil && (strings.HasPrefix(real, "/snap/") || filepath.Base(real) == "snap") {
		return true
	}
	fi, err := os.Stat(path)
	if err != nil || fi.Size() > 4096 {
		return false
	}
	data, err := os.ReadFile(path)
	return err == nil && strings.HasPrefix(string(data), "#!") && strings.Contains(string(data), "/snap/bin/")
}

func findBinary(names ...string) (string, error) {
	var firstErr error
	for _, n := range names {
		p, err := exec.LookPath(n)
		if err == nil {
			return p, nil
		}
		if firstErr == nil {
			firstErr = err
		}
	}
	return "", firstErr
}

func envValue(env []string, key string) string {
	val := ""
	for _, kv := range env {
		if k, v, ok := strings.Cut(kv, "="); ok && k == key {
			val = v
		}
	}
	return val
}

// DataDir is where PiDash keeps per-app browser profiles:
// $XDG_DATA_HOME/pidash, normally ~/.local/share/pidash.
func DataDir() (string, error) {
	if d := os.Getenv("XDG_DATA_HOME"); d != "" {
		return filepath.Join(d, "pidash"), nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".local", "share", "pidash"), nil
}
