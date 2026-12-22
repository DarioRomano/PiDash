package apps

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/DarioRomano/PiDash/internal/config"
)

func withLeave(t *testing.T, o LeaveOptions) {
	t.Helper()
	old := Leave
	Leave = o
	t.Cleanup(func() { Leave = old })
}

func loadedExtensions(argv []string) []string {
	for _, a := range argv {
		if v, ok := strings.CutPrefix(a, "--load-extension="); ok {
			return strings.Split(v, ",")
		}
	}
	return nil
}

// A website in Chromium gets PiDash's own extension, which leaves the app on
// Esc even when the keys come through a remote desktop.
func TestChromiumAppsLeaveWithEsc(t *testing.T) {
	fakeBrowsers(t, "chromium")
	withLeave(t, LeaveOptions{URL: "http://127.0.0.1:8080/", Hold: 2 * time.Second, Presses: 3})
	data := t.TempDir()
	launch, err := PrepareWebApp(config.App{ID: "spotify", URL: "https://open.spotify.com/", Browser: config.BrowserChromium}, data, nil, quiet)
	if err != nil {
		t.Fatal(err)
	}
	exts := loadedExtensions(launch.Argv)
	if len(exts) != 1 || filepath.Base(exts[0]) != leaveDirName {
		t.Fatalf("extensions = %v, want PiDash's own", exts)
	}
	bg, _ := os.ReadFile(filepath.Join(exts[0], "background.js"))
	if !strings.Contains(string(bg), `"http://127.0.0.1:8080/api/apps/leave"`) {
		t.Errorf("background.js does not ask PiDash to leave the app:\n%s", bg)
	}
	js, _ := os.ReadFile(filepath.Join(exts[0], "leave.js"))
	if !strings.Contains(string(js), "HOLD = 2000, PRESSES = 3") {
		t.Errorf("leave.js has the wrong settings:\n%s", js)
	}
	manifest, _ := os.ReadFile(filepath.Join(exts[0], "manifest.json"))
	if !strings.Contains(string(manifest), `"http://127.0.0.1:8080/*"`) {
		t.Errorf("manifest may not reach PiDash:\n%s", manifest)
	}
	if !slices.ContainsFunc(launch.Argv, func(a string) bool { return strings.Contains(a, "DisableLoadExtensionCommandLineSwitch") }) {
		t.Errorf("newer Chromium would refuse the extension: %v", launch.Argv)
	}

	// With the app's own extensions it comes along with them.
	own := filepath.Join(ExtensionsDir(data, "spotify"), "mine")
	os.MkdirAll(own, 0o700)
	os.WriteFile(filepath.Join(own, "manifest.json"), []byte(`{"manifest_version":3,"name":"x","version":"1"}`), 0o600)
	launch, err = PrepareWebApp(config.App{ID: "spotify", URL: "https://open.spotify.com/", Browser: config.BrowserChromium}, data, nil, quiet)
	if err != nil {
		t.Fatal(err)
	}
	if exts := loadedExtensions(launch.Argv); len(exts) != 2 {
		t.Errorf("extensions = %v, want the app's and PiDash's", exts)
	}

	// The extension can be dropped into a profile folder to be checked in a real browser (web/e2e).
	if out := os.Getenv("PIDASH_LEAVE_OUT"); out != "" {
		if _, err := writeLeaveExtension(out, Leave); err != nil {
			t.Fatal(err)
		}
	}
}

func TestNoEscExtensionWhenSwitchedOff(t *testing.T) {
	fakeBrowsers(t, "chromium", "firefox")
	app := config.App{ID: "web", URL: "https://example.com/", Browser: config.BrowserChromium}
	for _, o := range []LeaveOptions{{}, {URL: "http://127.0.0.1:8080/"}} {
		withLeave(t, o)
		launch, err := PrepareWebApp(app, t.TempDir(), nil, quiet)
		if err != nil {
			t.Fatal(err)
		}
		if exts := loadedExtensions(launch.Argv); exts != nil {
			t.Errorf("%+v: extensions = %v, want none", o, exts)
		}
	}
	// Firefox loads no unsigned extensions, and it does not decide the browser.
	withLeave(t, LeaveOptions{URL: "http://127.0.0.1:8080/", Presses: 3})
	app.Browser = config.BrowserFirefox
	launch, err := PrepareWebApp(app, t.TempDir(), nil, quiet)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(launch.Argv[0], "firefox") {
		t.Errorf("argv = %v, want Firefox still", launch.Argv)
	}
}
