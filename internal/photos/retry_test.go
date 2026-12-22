package photos

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"
)

// lateSource is a NAS that is not there at first.
type lateSource struct {
	mu    sync.Mutex
	err   error
	asked int
}

func (l *lateSource) Label() string                                     { return "NAS" }
func (l *lateSource) Folders(context.Context, string) ([]Folder, error) { return nil, nil }
func (l *lateSource) Items(context.Context, Folder) ([]Item, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.asked++
	if l.err != nil {
		return nil, l.err
	}
	return []Item{{Key: "a", Name: "a.jpg"}}, nil
}
func (l *lateSource) Fetch(context.Context, Item, bool) ([]byte, bool, error) { return nil, false, nil }
func (l *lateSource) HasPreviews() bool                                       { return false }
func (l *lateSource) DefaultSelection() Selection {
	return Selection{Folders: []Folder{{ID: "1", Name: "x", Path: "x"}}}
}

func TestANASThatStartsAfterThePiIsAskedAgainSoon(t *testing.T) {
	src := &lateSource{err: errors.New("no route to host")}
	s := New(Options{Source: src, RetryAfter: 10 * time.Millisecond, Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	go s.Run(ctx)
	time.Sleep(50 * time.Millisecond)
	src.mu.Lock()
	src.err = nil
	src.mu.Unlock()
	for end := time.Now().Add(10 * time.Second); s.Status().Count == 0 && time.Now().Before(end); {
		time.Sleep(5 * time.Millisecond)
	}
	if st := s.Status(); st.Count != 1 || st.Error != "" {
		t.Errorf("after the NAS came up: %d photos, error %q", st.Count, st.Error)
	}
}

func TestARefusedPasswordIsNotTriedOverAndOver(t *testing.T) {
	src := &lateSource{err: loginError(400)}
	s := New(Options{Source: src, RetryAfter: time.Millisecond, Log: slog.New(slog.NewTextHandler(io.Discard, nil))})
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	go s.Run(ctx)
	time.Sleep(200 * time.Millisecond)
	src.mu.Lock()
	defer src.mu.Unlock()
	if src.asked != 1 {
		t.Errorf("the NAS was asked %d times with a password it refused: it may block the Pi", src.asked)
	}
}

func TestHowLongToWaitBeforeReadingAgain(t *testing.T) {
	s := New(Options{Source: &lateSource{}})
	down := errors.New("down")
	for _, c := range []struct {
		err     error
		nothing bool
		fails   int
		want    time.Duration
	}{
		{down, true, 1, 30 * time.Second},
		{down, true, 3, 2 * time.Minute},
		{down, true, 50, 10 * time.Minute},
		{down, false, 1, 5 * time.Minute},
		{down, false, 50, 6 * time.Hour},
		{fmt.Errorf("x: %w", loginError(400)), true, 1, 0},
	} {
		if got := s.retryIn(c.err, c.nothing, c.fails); got != c.want {
			t.Errorf("retryIn(%v, %v, %d) = %v, want %v", c.err, c.nothing, c.fails, got, c.want)
		}
	}
	if !errors.Is(fmt.Errorf("x: %w", loginError(403)), ErrTwoStep) {
		t.Error("the settings page no longer recognises that a code is needed")
	}
}
