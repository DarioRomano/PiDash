package tv

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/DarioRomano/PiDash/internal/cec"
)

// decided lists what is in the history, oldest first, as "23:30 off".
func decided(s *Service) []string {
	out := []string{}
	for _, d := range s.History() {
		out = append([]string{d.At.Format("15:04 ") + d.What}, out...)
	}
	return out
}

func wantDecided(t *testing.T, s *Service, want ...string) {
	t.Helper()
	if got := decided(s); !slices.Equal(got, want) {
		t.Errorf("decided:\n got %q\nwant %q", got, want)
	}
}

// through steps through a stretch of time as Run does, twice a minute.
func through(s *Service, from, to time.Time) {
	for now := from; !now.After(to); now = now.Add(30 * time.Second) {
		s.Step(context.Background(), now)
	}
}

func TestHistoryOfAnEveningAndANight(t *testing.T) {
	set := &fakeTV{power: cec.PowerOn}
	elsewhere, shown, running := false, false, false
	s := scheduled(set, &elsewhere, &shown)
	s.opt.AppRunning = func() bool { return running }

	through(s, at(13, 17, 50), at(13, 23, 29)) // on already at 18:00
	running = true
	through(s, at(13, 23, 30), at(13, 23, 59))
	running, elsewhere = false, true
	through(s, at(14, 0, 0), at(14, 0, 29))
	elsewhere = false
	through(s, at(14, 0, 30), at(14, 0, 59))
	shown = true
	s.NoteActivity()
	through(s, at(14, 1, 0), at(14, 2, 0))
	through(s, at(14, 17, 50), at(14, 18, 10))
	// Hundreds of checks, and one line for each thing that changed.
	wantDecided(t, s, "18:00 already-on", "23:30 wait-app", "00:00 wait-other", "00:30 wait-unknown", "01:00 wait-button", "01:05 off", "18:00 on")
	if h := s.History(); h[0].What != DidOn {
		t.Errorf("the newest comes first, not %+v", h[0])
	}
}

func TestHistoryTellsOfGivingUp(t *testing.T) {
	elsewhere, shown := true, false
	s := scheduled(&fakeTV{power: cec.PowerOn}, &elsewhere, &shown)
	through(s, at(13, 23, 0), at(14, 9, 0))
	wantDecided(t, s, "23:30 wait-other", "05:30 gave-up")
	// The next night is a new one: the same reason is told again.
	through(s, at(14, 9, 0), at(14, 23, 40))
	wantDecided(t, s, "23:30 wait-other", "05:30 gave-up", "18:00 already-on", "23:30 wait-other")
}

func TestHistoryWhenTheSwitchOnTimeEndsTheWait(t *testing.T) {
	running := true
	s := newService(&fakeTV{power: cec.PowerOn}, &running)
	s.opt.On = &Clock{4, 0}
	through(s, at(13, 23, 0), at(14, 5, 0))
	wantDecided(t, s, "23:30 wait-app", "04:00 gave-up", "04:00 already-on")
}

func TestHistoryWhenTheTVIsSwitchedByHand(t *testing.T) {
	running := true
	s := newService(&fakeTV{power: cec.PowerOn}, &running)
	ctx := context.Background()
	// Nothing was waiting: the phone's buttons are not the schedule's doing.
	if err := s.SetPower(ctx, true); err != nil {
		t.Fatal(err)
	}
	wantDecided(t, s)
	through(s, at(13, 23, 0), at(13, 23, 40))
	if err := s.SetPower(ctx, false); err != nil {
		t.Fatal(err)
	}
	running = false
	through(s, at(13, 23, 41), at(13, 23, 50))
	if h := s.History(); len(h) != 2 || h[0].What != DidByHand || h[1].What != WaitApp {
		t.Errorf("history = %+v", h)
	}
}

func TestHistoryWhenTheTVWentOffByItself(t *testing.T) {
	elsewhere, shown := false, false
	s := scheduled(&fakeTV{power: cec.PowerOn}, &elsewhere, &shown)
	through(s, at(13, 23, 0), at(13, 23, 40))
	s.NoteStandby()
	through(s, at(13, 23, 41), at(13, 23, 50))
	wantDecided(t, s, "23:30 wait-unknown", "23:41 already-off")
}

// deafTV cannot be told anything.
type deafTV struct{ fakeTV }

func (*deafTV) Standby(context.Context) error { return errors.New("no answer") }
func (*deafTV) Wake(context.Context) error    { return errors.New("no answer") }

func TestHistoryDoesNotClaimWhatFailed(t *testing.T) {
	elsewhere, shown := false, true
	s := scheduled(&deafTV{fakeTV{silent: true}}, &elsewhere, &shown)
	through(s, at(13, 17, 50), at(13, 23, 40))
	wantDecided(t, s, "18:00 on-failed", "23:30 off-failed")
}

func TestHistoryIsBounded(t *testing.T) {
	running, elsewhere, shown := false, false, false
	s := scheduled(&fakeTV{power: cec.PowerOn}, &elsewhere, &shown)
	s.opt.AppRunning = func() bool { return running }
	s.Step(context.Background(), at(13, 23, 29))
	for i := range 3 * remembered {
		running = i%2 == 0
		s.Step(context.Background(), at(13, 23, 30).Add(time.Duration(i)*time.Minute))
	}
	h := s.History()
	if len(h) != remembered {
		t.Fatalf("%d decisions are kept, want %d", len(h), remembered)
	}
	if last := at(13, 23, 30).Add((3*remembered - 1) * time.Minute); !h[0].At.Equal(last) || h[0].What != WaitUnknown {
		t.Errorf("the newest is %+v, want the one of %v", h[0], last)
	}
	// What is handed out is a copy.
	h[0].What = "changed"
	if s.History()[0].What != WaitUnknown {
		t.Error("the history can be changed from outside")
	}
}
