package update

import (
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The updater is a script that can fail half way: no network, a damaged
// download. PiDash must notice, say so, and be able to try again.
func TestAFailedUpdateCanBeTriedAgain(t *testing.T) {
	for name, body := range map[string]string{"fails": "exit 1\n", "ends without a new version": "exit 0\n"} {
		script := filepath.Join(t.TempDir(), "update.sh")
		if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
			t.Fatal(err)
		}
		night := time.Date(2026, 12, 22, 3, 10, 0, 0, time.UTC)
		s := New(Options{Current: "v0.17.0", Script: script, Auto: true, Now: func() time.Time { return night },
			Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
		s.latest = "v0.18.0"
		if err := s.Install(); err != nil {
			t.Fatal(err)
		}
		for end := time.Now().Add(20 * time.Second); s.Status().Installing && time.Now().Before(end); {
			time.Sleep(50 * time.Millisecond)
		}
		if st := s.Status(); st.Installing || st.Error == "" || !st.Available {
			t.Fatalf("%s: status = %+v, want an error and the update still on offer", name, st)
		}
		if s.shouldInstall(night.Add(20 * time.Minute)) {
			t.Errorf("%s: tried again the same night", name)
		}
		if !s.shouldInstall(night.Add(24 * time.Hour)) {
			t.Errorf("%s: not tried again the next night", name)
		}
	}
}
