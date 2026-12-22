package tv

import (
	"context"
	"io"
	"log/slog"
	"testing"

	"github.com/DarioRomano/PiDash/internal/cec"
)

func scheduled(set TV, elsewhere, shown *bool) *Service {
	off, on := Clock{23, 30}, Clock{18, 0}
	return New(Options{Off: &off, On: &on, TV: set, Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Elsewhere: func() bool { return *elsewhere }, Shown: func() bool { return *shown }})
}

func TestScheduledOnLeavesATVThatIsOnAlone(t *testing.T) {
	ctx := context.Background()
	for name, c := range map[string]struct {
		power     cec.Power
		silent    bool
		elsewhere bool
		wakes     int
	}{
		"watching Netflix":                   {power: cec.PowerOn, elsewhere: true},
		"on, not known what it shows":        {power: cec.PowerOn},
		"does not say, but shows a console":  {silent: true, elsewhere: true},
		"in standby":                         {power: cec.PowerStandby, wakes: 1},
		"does not say, and nothing is known": {silent: true, wakes: 1},
		"in standby, last seen on an input":  {power: cec.PowerStandby, elsewhere: true, wakes: 1},
	} {
		set := &fakeTV{power: c.power, silent: c.silent}
		shown := false
		s := scheduled(set, &c.elsewhere, &shown)
		s.Step(ctx, at(13, 17, 59))
		s.Step(ctx, at(13, 18, 0))
		if set.wakes != c.wakes {
			t.Errorf("%s: wakes = %d, want %d", name, set.wakes, c.wakes)
		}
	}
}

func TestScheduledOffWaitsWhileItIsNotKnownWhatTheTVShows(t *testing.T) {
	ctx := context.Background()
	set := &fakeTV{power: cec.PowerOn}
	elsewhere, shown := false, false
	s := scheduled(set, &elsewhere, &shown)
	s.Step(ctx, at(13, 23, 29))
	s.Step(ctx, at(13, 23, 30))
	s.Step(ctx, at(14, 0, 40))
	if set.standbys != 0 {
		t.Fatal("the TV was switched off while someone may have been watching one of its own apps")
	}
	// A button reaches the Pi: the TV shows it. It does not go off that moment, only once it is quiet.
	shown = true
	s.NoteActivity()
	s.Step(ctx, at(14, 0, 41))
	s.Step(ctx, at(14, 0, 45))
	if set.standbys != 0 {
		t.Fatal("the TV went off right after a button was pressed")
	}
	s.Step(ctx, at(14, 0, 46))
	if set.standbys != 1 {
		t.Errorf("after five quiet minutes: standbys = %d", set.standbys)
	}
}

func TestAMissedSwitchOffIsNotMadeUpForTheNextDay(t *testing.T) {
	ctx := context.Background()
	set := &fakeTV{power: cec.PowerOn}
	elsewhere, shown := false, false
	s := scheduled(set, &elsewhere, &shown)
	s.Step(ctx, at(13, 23, 29))
	s.Step(ctx, at(13, 23, 30))
	s.Step(ctx, at(14, 5, 31))
	shown = true
	s.Step(ctx, at(14, 9, 0))
	s.Step(ctx, at(14, 9, 30))
	if set.standbys != 0 {
		t.Errorf("the TV was switched off the next morning: %d", set.standbys)
	}
}

func TestScheduledOffWhenTheTVShowsThePi(t *testing.T) {
	set := &fakeTV{power: cec.PowerOn}
	elsewhere, shown := false, true
	s := scheduled(set, &elsewhere, &shown)
	s.Step(context.Background(), at(13, 23, 29))
	s.Step(context.Background(), at(13, 23, 30))
	if set.standbys != 1 {
		t.Errorf("standbys = %d, want 1 at once", set.standbys)
	}
}
