package server

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/DarioRomano/PiDash/internal/apps"
)

// PiDash's own browser extension may leave an app, and nothing else; other
// extensions and websites may not even do that.
func TestOnlyPiDashsOwnExtensionMayLeaveAnApp(t *testing.T) {
	s := &Server{log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	reached := false
	h := s.guarded(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached = true }))
	own := apps.LeaveOrigin()
	for _, c := range []struct {
		name, method, path, origin, from string
		want                             bool
	}{
		{"own extension", "POST", apps.LeavePath, own, "127.0.0.1:5000", true},
		{"own extension, something else", "POST", "/api/apps/start", own, "127.0.0.1:5000", false},
		{"own extension, from another computer", "POST", apps.LeavePath, own, "192.168.1.9:5000", false},
		{"another extension", "POST", apps.LeavePath, "chrome-extension://" + strings.Repeat("a", 32), "127.0.0.1:5000", false},
		{"a website", "POST", apps.LeavePath, "https://example.com", "127.0.0.1:5000", false},
	} {
		reached = false
		r := httptest.NewRequest(c.method, "http://127.0.0.1:8080"+c.path, nil)
		r.RemoteAddr = c.from
		r.Header.Set("Origin", c.origin)
		r.Header.Set("Sec-Fetch-Site", "cross-site")
		h.ServeHTTP(httptest.NewRecorder(), r)
		if reached != c.want {
			t.Errorf("%s: let through = %v, want %v", c.name, reached, c.want)
		}
	}
}
