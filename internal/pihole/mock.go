package pihole

import (
	"context"
	"math"
	"sync"
	"time"
)

// Mock is a Pi-hole for development and tests: a household's day of
// queries, with the evening busiest, and a switch that does what it is told.
type Mock struct {
	mu    sync.Mutex
	until time.Time
	off   bool
	// Now is the clock; nil is the real one.
	Now func() time.Time
}

func (m *Mock) clock() time.Time {
	if m.Now != nil {
		return m.Now()
	}
	return time.Now()
}

// Overview implements what the server asks of a Pi-hole.
func (m *Mock) Overview(context.Context) (Overview, error) {
	now := m.clock()
	m.mu.Lock()
	if m.off && !m.until.IsZero() && now.After(m.until) {
		m.off, m.until = false, time.Time{}
	}
	o := Overview{Blocking: "enabled", Domains: 186_402, Updated: now.Add(-26 * time.Hour).Unix(), Clients: 9, Now: now.Unix()}
	if m.off {
		o.Blocking = "disabled"
		if !m.until.IsZero() {
			o.Until = m.until.Unix()
		}
	}
	m.mu.Unlock()
	// 144 slots of ten minutes; quiet at night, busy in the evening.
	start := now.Truncate(10 * time.Minute).Add(-143 * 10 * time.Minute)
	for i := 0; i < 144; i++ {
		at := start.Add(time.Duration(i) * 10 * time.Minute)
		h := float64(at.Hour()) + float64(at.Minute())/60
		// Quiet at night, a little at noon, most in the evening.
		busy := 0.08 + 0.35*math.Exp(-(h-12.5)*(h-12.5)/8) + 0.9*math.Exp(-(h-20.5)*(h-20.5)/6) + 0.05*math.Sin(h*2.3)
		total := int(40 + 260*busy)
		blocked := total * (18 + (i*7)%9) / 100
		o.History = append(o.History, Slot{At: at.Unix(), Total: total, Blocked: blocked})
		o.Queries += total
		o.Blocked += blocked
	}
	o.Percent = 100 * float64(o.Blocked) / float64(o.Queries)
	o.Top = []Count{
		{"googleads.g.doubleclick.net", 1824}, {"app-measurement.com", 1310}, {"telemetry.example-tv.com", 966},
		{"graph.instagram-ads.example", 612}, {"pixel.adsafeprotected.com", 404}, {"stats.wp.com", 231},
	}
	o.Devices = []Count{
		{"Living room TV", 6120}, {"Phone", 4410}, {"Laptop", 3302}, {"Tablet", 1688}, {"raspberrypi", 902}, {"Printer", 87},
	}
	return o, nil
}

// SetBlocking implements what the server asks of a Pi-hole.
func (m *Mock) SetBlocking(_ context.Context, on bool, d time.Duration) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.off, m.until = !on, time.Time{}
	if !on && d > 0 {
		m.until = m.clock().Add(d)
	}
	return nil
}

// Close implements what the server asks of a Pi-hole.
func (m *Mock) Close(context.Context) {}
