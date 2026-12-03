// Package pihole reads how a Pi-hole is doing, and switches its blocking off
// for a while and on again: what its own web interface shows, for the TV.
//
// It speaks the interface of Pi-hole 6 (2025 and later): a session is opened
// with the password, or better with an application password, and kept for
// as long as Pi-hole allows, since Pi-hole only has room for so many.
package pihole

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"
)

// Options say where the Pi-hole is and how to sign in.
type Options struct {
	// URL is the address its web interface is opened with, without
	// "/admin": "http://127.0.0.1" for one on the Pi itself.
	URL string
	// Password is its password, or an application password made for
	// PiDash (Pi-hole: Settings, Web interface / API), which also works
	// where Pi-hole asks for a code of 2-step verification. Empty for a
	// Pi-hole without a password.
	Password string
	// InsecureTLS accepts the certificate Pi-hole makes for itself.
	InsecureTLS bool
	// Lists is how many of the most blocked domains and the busiest devices
	// to read; 0 reads none.
	Lists int
}

// Count is a domain or a device, and how many queries it made.
type Count struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

// Slot is a stretch of time (Pi-hole keeps ten minutes each) and its queries.
type Slot struct {
	At      int64 `json:"at"`
	Total   int   `json:"total"`
	Blocked int   `json:"blocked"`
}

// Overview is what the TV shows: the last 24 hours.
type Overview struct {
	Queries int     `json:"queries"`
	Blocked int     `json:"blocked"`
	Percent float64 `json:"percent"`
	// Domains is how many domains its block lists hold; Updated when they
	// were last fetched (0 for not known).
	Domains int   `json:"domains"`
	Updated int64 `json:"updated,omitempty"`
	// Clients is how many devices asked something in the last 24 hours.
	Clients int `json:"clients"`
	// Blocking is "enabled", "disabled", or another word Pi-hole uses;
	// Until is when a pause ends, in seconds since 1970 (0: none).
	Blocking string        `json:"blocking"`
	Until    int64         `json:"until,omitempty"`
	History  []Slot        `json:"history"`
	Top      []Count       `json:"topBlocked,omitempty"`
	Devices  []Count       `json:"topDevices,omitempty"`
	Now      int64         `json:"now"`
	Took     time.Duration `json:"-"`
}

// Client is one Pi-hole.
type Client struct {
	opt  Options
	base string
	http *http.Client
	now  func() time.Time

	mu  sync.Mutex
	sid string
	// signed: a session is open, or none is needed ("no auth for local user").
	signed bool
}

// New returns a client for the Pi-hole at o.URL.
func New(o Options) *Client {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	if o.InsecureTLS {
		tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true} //nolint:gosec // asked for: Pi-hole's own certificate
	}
	base := strings.TrimRight(strings.TrimSpace(o.URL), "/")
	// The address as copied from the browser ends in /admin, or in a page of it.
	if i := strings.Index(base, "/admin"); i > 0 {
		base = base[:i]
	}
	base = strings.TrimSuffix(base, "/api")
	return &Client{opt: o, base: base, http: &http.Client{Timeout: 15 * time.Second, Transport: tr}, now: time.Now}
}

// Errors that say what to do.
var (
	errOld      = errors.New("this Pi-hole is older than version 6, whose interface PiDash speaks: update it with \"pihole -up\"")
	errPassword = errors.New("Pi-hole does not accept the password")
	errTwoStep  = errors.New("Pi-hole asks for a code of 2-step verification: give PiDash an application password instead (Pi-hole: Settings, Web interface / API, Configure app password)")
	errSeats    = errors.New("Pi-hole has no room for another session just now; it frees one within half an hour, or at once when old ones are removed (Pi-hole: Settings, Web interface / API)")
)

// call asks Pi-hole something; with signIn it signs in first where needed,
// and once more if the session ran out.
func (c *Client) call(ctx context.Context, method, path string, body, out any) error {
	for attempt := 0; ; attempt++ {
		sid, err := c.session(ctx, attempt > 0)
		if err != nil {
			return err
		}
		status, data, err := c.do(ctx, method, path, sid, body)
		if err != nil {
			return err
		}
		if status == http.StatusUnauthorized && attempt == 0 {
			continue // the session ran out: a new one
		}
		if err := answer(status, data, path); err != nil {
			return err
		}
		if out == nil {
			return nil
		}
		if err := json.Unmarshal(data, out); err != nil {
			return fmt.Errorf("the answer to %s did not come from a Pi-hole: is the address right?", path)
		}
		return nil
	}
}

func answer(status int, data []byte, path string) error {
	switch {
	case status == http.StatusNotFound && strings.HasPrefix(path, "/api/auth"):
		return errOld
	case status == http.StatusNotFound:
		return fmt.Errorf("this Pi-hole does not know %s: is it version 6 or newer?", path)
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return errPassword
	case status == http.StatusTooManyRequests:
		return errSeats
	case status < 200 || status > 299:
		var e struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(data, &e) == nil && e.Error.Message != "" {
			return fmt.Errorf("Pi-hole answered: %s", e.Error.Message)
		}
		return fmt.Errorf("Pi-hole answered HTTP %d", status)
	}
	return nil
}

func (c *Client) do(ctx context.Context, method, path, sid string, body any) (int, []byte, error) {
	var in io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return 0, nil, err
		}
		in = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, in)
	if err != nil {
		return 0, nil, errors.New("the address of the Pi-hole is not one; it starts with http:// or https://")
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if sid != "" {
		req.Header.Set("X-FTL-SID", sid)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		return 0, nil, fmt.Errorf("the Pi-hole at %s cannot be reached: %w", c.base, err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return 0, nil, err
	}
	return resp.StatusCode, data, nil
}

// session returns the session to ask with, opening one where needed. ""
// is a fine answer: a Pi-hole without a password needs none.
func (c *Client) session(ctx context.Context, renew bool) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.signed && !renew {
		return c.sid, nil
	}
	c.signed, c.sid = false, ""
	if c.base == "" {
		return "", errors.New("the address of the Pi-hole is needed")
	}
	status, data, err := c.do(ctx, http.MethodPost, "/api/auth", "", map[string]string{"password": c.opt.Password})
	if err != nil {
		return "", err
	}
	var s struct {
		Session struct {
			Valid bool   `json:"valid"`
			SID   string `json:"sid"`
		} `json:"session"`
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	_ = json.Unmarshal(data, &s)
	switch {
	case status == http.StatusOK && s.Session.Valid:
		// Without a session ID where none is needed, as for the Pi itself.
		c.sid, c.signed = s.Session.SID, true
		return c.sid, nil
	case strings.Contains(s.Error.Message, "2FA"):
		// "No 2FA token found": the password was right, a code is wanted.
		return "", errTwoStep
	case status == http.StatusUnauthorized:
		return "", errPassword
	}
	if err := answer(status, data, "/api/auth"); err != nil {
		return "", err
	}
	if !json.Valid(data) {
		return "", errors.New("the answer did not come from a Pi-hole: is the address right?")
	}
	return "", errPassword
}

// Close ends the session, so that it does not take up a place at Pi-hole
// until it runs out.
func (c *Client) Close(ctx context.Context) {
	c.mu.Lock()
	sid := c.sid
	c.sid, c.signed = "", false
	c.mu.Unlock()
	if sid != "" {
		_, _, _ = c.do(ctx, http.MethodDelete, "/api/auth", sid, nil)
	}
}

// Overview reads the last 24 hours.
func (c *Client) Overview(ctx context.Context) (Overview, error) {
	start := c.now()
	var o Overview
	var sum struct {
		Queries struct {
			Total   int     `json:"total"`
			Blocked int     `json:"blocked"`
			Percent float64 `json:"percent_blocked"`
		} `json:"queries"`
		Clients struct {
			Active int `json:"active"`
		} `json:"clients"`
		Gravity struct {
			Domains int   `json:"domains_being_blocked"`
			Updated int64 `json:"last_update"`
		} `json:"gravity"`
	}
	if err := c.call(ctx, http.MethodGet, "/api/stats/summary", nil, &sum); err != nil {
		return o, err
	}
	o.Queries, o.Blocked, o.Percent = sum.Queries.Total, sum.Queries.Blocked, sum.Queries.Percent
	o.Domains, o.Updated, o.Clients = sum.Gravity.Domains, sum.Gravity.Updated, sum.Clients.Active

	blocking, err := c.blocking(ctx)
	if err != nil {
		return o, err
	}
	o.Blocking, o.Until = blocking.state, blocking.until

	var hist struct {
		History []struct {
			Timestamp float64 `json:"timestamp"`
			Total     int     `json:"total"`
			Blocked   int     `json:"blocked"`
		} `json:"history"`
	}
	if err := c.call(ctx, http.MethodGet, "/api/history", nil, &hist); err != nil {
		return o, err
	}
	o.History = make([]Slot, 0, len(hist.History))
	for _, h := range hist.History {
		o.History = append(o.History, Slot{At: int64(h.Timestamp), Total: h.Total, Blocked: h.Blocked})
	}
	sort.Slice(o.History, func(i, j int) bool { return o.History[i].At < o.History[j].At })

	if n := c.opt.Lists; n > 0 {
		var top struct {
			Domains []struct {
				Domain string `json:"domain"`
				Count  int    `json:"count"`
			} `json:"domains"`
		}
		if err := c.call(ctx, http.MethodGet, fmt.Sprintf("/api/stats/top_domains?blocked=true&count=%d", n), nil, &top); err != nil {
			return o, err
		}
		for _, d := range top.Domains {
			o.Top = append(o.Top, Count{Name: d.Domain, Count: d.Count})
		}
		var clients struct {
			Clients []struct {
				IP    string `json:"ip"`
				Name  string `json:"name"`
				Count int    `json:"count"`
			} `json:"clients"`
		}
		if err := c.call(ctx, http.MethodGet, fmt.Sprintf("/api/stats/top_clients?count=%d", n), nil, &clients); err != nil {
			return o, err
		}
		for _, d := range clients.Clients {
			name := strings.TrimSpace(d.Name)
			if name == "" {
				name = d.IP
			}
			o.Devices = append(o.Devices, Count{Name: name, Count: d.Count})
		}
	}
	o.Now = c.now().Unix()
	o.Took = c.now().Sub(start)
	return o, nil
}

type blockingState struct {
	state string
	until int64
}

func (c *Client) blocking(ctx context.Context) (blockingState, error) {
	var b struct {
		Blocking string   `json:"blocking"`
		Timer    *float64 `json:"timer"`
	}
	if err := c.call(ctx, http.MethodGet, "/api/dns/blocking", nil, &b); err != nil {
		return blockingState{}, err
	}
	st := blockingState{state: b.Blocking}
	if b.Timer != nil && *b.Timer > 0 {
		st.until = c.now().Add(time.Duration(*b.Timer * float64(time.Second))).Unix()
	}
	return st, nil
}

// SetBlocking switches blocking on, or off: for so long, then on again by
// itself, or with 0 until it is switched on.
func (c *Client) SetBlocking(ctx context.Context, on bool, d time.Duration) error {
	body := map[string]any{"blocking": on, "timer": nil}
	if !on && d > 0 {
		body["timer"] = int(d.Seconds())
	}
	return c.call(ctx, http.MethodPost, "/api/dns/blocking", body, nil)
}
