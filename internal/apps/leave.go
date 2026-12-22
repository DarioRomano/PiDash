package apps

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// LeaveOptions say how a website app is left with the Esc key from inside
// the browser. PiDash otherwise hears Esc and the remote's Back on the input
// devices themselves, but keys typed through a remote desktop (Raspberry Pi
// Connect, VNC) reach only the window with the keyboard: a small built-in
// extension listens there and asks PiDash to leave the app.
type LeaveOptions struct {
	// URL is PiDash's own address, "http://127.0.0.1:8080/". Empty: no extension.
	URL string
	// Hold is how long Esc is held to leave; 0 switches holding off.
	Hold time.Duration
	// Presses is how many quick presses of Esc in a row leave; 0 switches it off.
	Presses int
}

// Leave is set by the command that starts an app, before PrepareWebApp.
var Leave LeaveOptions

// leaveDirName is the built-in extension's folder. Commas would split it
// where the browser is told of the folders.
const leaveDirName = "pidash-leave"

// leaveKey is a public key that gives the extension the same identity
// wherever its folder is; nothing is signed with it. Without it the browser
// derives the identity from the folder's path.
const leaveKey = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAlVpSSIg5Qs+DQmuN7P+66o3kvXTdOBmZDI39pX752wTb4Utt3Pu+CSTYhX4WCmNcdLBTuXNjt+cnqQXNygccp7lbomDLcAPURDpc6BMB3InB8TlU6bAX2iTjvOXsiOKL+O+X5S4Aboc7EMKAJTGpJVsKmWtXNd2qk+OmWphuD2pdNG+VGy9lybxzcmNMxQpDBRuCREwGsJUibCOtvEK6CbrLd1oSRLwL2FpH0QOLaBxNhNEP07K0CqyKKEU/v24WxKTCWhdQ/dSZ2hBJKtYdnWKAa4ggXUMJy1iCmjM0S3v/JRrkBIFhYz0Q90kox5/z1uI8Zuu7HZcL7BV5+cMZOwIDAQAB"

// LeavePath is what the extension asks of PiDash: what the remote's Back
// does, not Stop, so an app that plays music in the background carries on.
const LeavePath = "/api/apps/leave"

// LeaveOrigin is the origin the browser puts on the extension's requests,
// so that the server can tell them from a website's. Chromium's identity of
// an extension is the first half of its key's SHA-256, written with a to p.
func LeaveOrigin() string {
	der, err := base64.StdEncoding.DecodeString(leaveKey)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(der)
	id := make([]byte, 0, 32)
	for _, b := range sum[:16] {
		id = append(id, 'a'+b>>4, 'a'+b&0x0f)
	}
	return "chrome-extension://" + string(id)
}

// writeLeaveExtension writes the built-in extension into dir (rewritten on
// every launch, so a new address or setting takes effect) and returns its folder.
func writeLeaveExtension(dir string, o LeaveOptions) (string, error) {
	base := strings.TrimRight(o.URL, "/")
	if base == "" || (o.Hold <= 0 && o.Presses <= 0) {
		return "", nil
	}
	if !strings.HasPrefix(base, "http://") && !strings.HasPrefix(base, "https://") {
		return "", fmt.Errorf("pidash address %q is not http(s)", o.URL)
	}
	ext := filepath.Join(dir, leaveDirName)
	if err := os.MkdirAll(ext, 0o700); err != nil {
		return "", err
	}
	manifest, _ := json.MarshalIndent(map[string]any{
		"manifest_version": 3,
		"name":             "PiDash: Esc goes back to the dashboard",
		"version":          "1.0",
		"key":              leaveKey,
		"description":      "Holding Esc, or pressing it a few times quickly, closes this app and returns to PiDash.",
		"host_permissions": []string{base + "/*"},
		"background":       map[string]any{"service_worker": "background.js"},
		"content_scripts": []map[string]any{{
			"matches": []string{"<all_urls>"}, "js": []string{"leave.js"},
			"run_at": "document_start", "all_frames": true,
		}},
	}, "", "  ")
	leave, _ := json.Marshal(base + LeavePath)
	background := "// Written by PiDash on every launch of an app.\n" +
		"chrome.runtime.onMessage.addListener((m) => {\n" +
		"  if (m === \"leave\") fetch(" + string(leave) + ", { method: \"POST\", headers: { \"Content-Type\": \"application/json\" }, body: \"{}\" }).catch(() => {});\n" +
		"});\n"
	content := fmt.Sprintf(leaveScript, o.Hold.Milliseconds(), o.Presses)
	for name, body := range map[string][]byte{"manifest.json": manifest, "background.js": []byte(background), "leave.js": []byte(content)} {
		if err := os.WriteFile(filepath.Join(ext, name), body, 0o600); err != nil {
			return "", err
		}
	}
	return ext, nil
}

// leaveScript runs in every page of the app. Esc still reaches the page as
// always; only holding it, or a quick run of presses, leaves.
const leaveScript = `// Written by PiDash on every launch of an app.
(() => {
  const HOLD = %d, PRESSES = %d, WITHIN = 1500;
  let down = 0, presses = [], sent = 0;
  const leave = () => {
    if (Date.now() - sent < 3000) return;
    sent = Date.now();
    presses = [];
    down = 0;
    try { chrome.runtime.sendMessage("leave"); } catch {}
  };
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const now = Date.now();
    if (e.repeat) {
      if (HOLD > 0 && down && now - down >= HOLD) leave();
      return;
    }
    down = now;
    presses = presses.filter((t) => now - t < WITHIN);
    presses.push(now);
    if (PRESSES > 0 && presses.length >= PRESSES) leave();
  }, true);
  addEventListener("keyup", (e) => { if (e.key === "Escape") down = 0; }, true);
})();
`
