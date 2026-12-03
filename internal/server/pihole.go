package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/DarioRomano/PiDash/internal/pihole"
)

// Pihole is what the server asks of a Pi-hole: pihole.Client, or
// pihole.Mock in development.
type Pihole interface {
	Overview(ctx context.Context) (pihole.Overview, error)
	SetBlocking(ctx context.Context, on bool, d time.Duration) error
	Close(ctx context.Context)
}

// piholeFresh is how long an overview is shown before Pi-hole is asked again.
const piholeFresh = 10 * time.Second

// handlePihole returns the Pi-hole's last 24 hours, for its page on the TV.
// Which devices asked for which domains is for whoever looks at the TV, as
// Pi-hole's own pages are for whoever has its password: other devices on
// the network are not told.
func (s *Server) handlePihole(w http.ResponseWriter, r *http.Request) {
	if !fromThisPi(r) {
		http.Error(w, "the Pi-hole's page is shown on the TV only", http.StatusForbidden)
		return
	}
	if s.pihole == nil {
		http.Error(w, "no Pi-hole is set up", http.StatusNotFound)
		return
	}
	o, err := s.piholeOverview(r.Context(), false)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	if s.cfg.Pihole.HideLists {
		o.Top, o.Devices = nil, nil
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, o)
}

func (s *Server) piholeOverview(ctx context.Context, fresh bool) (pihole.Overview, error) {
	s.piholeMu.Lock()
	defer s.piholeMu.Unlock()
	if !fresh && s.piholeLast != nil && time.Since(s.piholeAt) < piholeFresh {
		return *s.piholeLast, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	o, err := s.pihole.Overview(ctx)
	if err != nil {
		return o, err
	}
	s.piholeLast, s.piholeAt = &o, time.Now()
	return o, nil
}

// handlePiholeBlocking pauses blocking for a number of minutes (0: until it
// is switched on again), or switches it on. From the TV only, like the page.
func (s *Server) handlePiholeBlocking(w http.ResponseWriter, r *http.Request) {
	if !fromThisPi(r) {
		http.Error(w, "the Pi-hole is switched from the TV only", http.StatusForbidden)
		return
	}
	if !s.pin.allow(w, r) {
		return
	}
	if s.pihole == nil {
		http.Error(w, "no Pi-hole is set up", http.StatusNotFound)
		return
	}
	var req struct {
		On      bool `json:"on"`
		Minutes int  `json:"minutes"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil || req.Minutes < 0 || req.Minutes > 24*60 {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if err := s.pihole.SetBlocking(ctx, req.On, time.Duration(req.Minutes)*time.Minute); err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	s.log.Info("pi-hole blocking switched from the TV", "on", req.On, "minutes", req.Minutes)
	o, err := s.piholeOverview(ctx, true)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	if s.cfg.Pihole.HideLists {
		o.Top, o.Devices = nil, nil
	}
	writeJSON(w, o)
}

// handleTestPihole signs in to the Pi-hole on the settings page, and says
// how its day went. An empty password is the stored one, for the same
// Pi-hole only.
func (s *Server) handleTestPihole(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req struct {
		URL         string `json:"url"`
		Password    string `json:"password"`
		InsecureTLS bool   `json:"insecureTls"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(req.URL) == "" {
		http.Error(w, "Enter the address of the Pi-hole first.", http.StatusUnprocessableEntity)
		return
	}
	if req.Password == "" && s.settings != nil {
		req.Password = s.settings.PiholePassword(req.URL)
	}
	hole := pihole.New(pihole.Options{URL: req.URL, Password: req.Password, InsecureTLS: req.InsecureTLS})
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	defer hole.Close(context.WithoutCancel(ctx))
	o, err := hole.Overview(ctx)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"ok": true, "queries": o.Queries, "percent": o.Percent, "blocking": o.Blocking})
}
