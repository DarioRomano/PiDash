package tv

import "time"

// What the schedule can have decided.
const (
	DidOn        = "on"          // switched the TV on
	DidOnFailed  = "on-failed"   // tried to, and the TV could not be told
	DidLeave     = "already-on"  // left it alone: it was on already
	DidOff       = "off"         // switched the TV off
	DidOffAgain  = "already-off" // the same, though it was in standby already
	DidOffFailed = "off-failed"  // tried to, and the TV could not be told
	WaitApp      = "wait-app"    // not switched off yet: an app is running
	WaitOther    = "wait-other"  // … the TV shows something else
	WaitUnknown  = "wait-unknown"
	WaitButton   = "wait-button" // … a button was pressed a moment ago
	DidGiveUp    = "gave-up"     // waited in vain: the TV stays on that night
	DidByHand    = "by-hand"     // waited until somebody switched the TV from here
)

// Decision is one thing the schedule decided, and when.
type Decision struct {
	At   time.Time `json:"at"`
	What string    `json:"what"`
}

// remembered is how many decisions are kept: a few days' worth, or one night
// in which somebody went back and forth between apps.
const remembered = 20

// noteLocked records a decision. A wait is looked at again at every step, and
// recorded only when it begins or its reason changes.
func (s *Service) noteLocked(what string, now time.Time) {
	switch what {
	case WaitApp, WaitOther, WaitUnknown, WaitButton:
		if s.waiting == what {
			return
		}
		s.waiting = what
	default:
		s.waiting = ""
	}
	if len(s.history) == remembered {
		s.history = append(s.history[:0], s.history[1:]...)
	}
	s.history = append(s.history, Decision{At: now, What: what})
}

func (s *Service) note(what string, now time.Time) {
	s.mu.Lock()
	s.noteLocked(what, now)
	s.mu.Unlock()
}

// History lists the schedule's latest decisions, newest first. It is kept in
// memory only, so it begins anew when PiDash starts.
func (s *Service) History() []Decision {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Decision, 0, len(s.history))
	for i := len(s.history) - 1; i >= 0; i-- {
		out = append(out, s.history[i])
	}
	return out
}
