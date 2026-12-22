package cec

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWhatTheTVShowsIsKeptOverARestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "tv.json")
	now := time.Now()
	var before, after Controller
	before.seen.away()
	if err := WriteSight(path, before.Sight(), now); err != nil {
		t.Fatal(err)
	}
	s, ok := ReadSight(path, now.Add(5*time.Second))
	if !ok {
		t.Fatal("nothing was kept")
	}
	after.SetSight(s)
	if left, _ := after.LastElsewhere(); !after.Elsewhere() || after.Shown() || left.IsZero() {
		t.Errorf("after the restart: elsewhere=%v shown=%v left=%v", after.Elsewhere(), after.Shown(), left)
	}
	if _, ok := ReadSight(path, now); ok {
		t.Error("it was believed twice")
	}
	// After a longer break nobody knows what the TV did meanwhile.
	if err := WriteSight(path, before.Sight(), now); err != nil {
		t.Fatal(err)
	}
	if _, ok := ReadSight(path, now.Add(time.Hour)); ok {
		t.Error("something an hour old was believed")
	}
	if err := os.WriteFile(path, []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, ok := ReadSight(path, now); ok {
		t.Error("a damaged file was believed")
	}
}
