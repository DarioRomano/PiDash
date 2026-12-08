package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/DarioRomano/PiDash/internal/hearth"
)

// Hearth is what the server asks of a Hearth server: hearth.Client, or
// hearth.Mock in development.
type Hearth interface {
	Game(ctx context.Context) (hearth.Game, error)
	QuizRight(ctx context.Context, question string) error
}

// hearthFresh is how long the game is shown before Hearth is asked again.
const hearthFresh = 30 * time.Second

// handleHearth returns the household's game, for its page on the TV and for
// Haku and Milo on the dashboard. Who did what at home is for the people in
// front of the TV, as Hearth itself is: other devices are not told.
func (s *Server) handleHearth(w http.ResponseWriter, r *http.Request) {
	if !fromThisPi(r) {
		http.Error(w, "the household's game is shown on the TV only", http.StatusForbidden)
		return
	}
	if s.hearth == nil {
		http.Error(w, "no Hearth is set up", http.StatusNotFound)
		return
	}
	g, err := s.hearthGame(r.Context(), false)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(g.Raw)
}

func (s *Server) hearthGame(ctx context.Context, fresh bool) (hearth.Game, error) {
	s.hearthMu.Lock()
	defer s.hearthMu.Unlock()
	if !fresh && s.hearthLast != nil && time.Since(s.hearthAt) < hearthFresh {
		return *s.hearthLast, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	g, err := s.hearth.Game(ctx)
	if err != nil {
		return g, err
	}
	s.hearthLast, s.hearthAt = &g, time.Now()
	return g, nil
}

// handleHearthQuiz tells Hearth a photo-quiz question was answered right on
// the TV, which counts towards the household's quests. From the TV only.
func (s *Server) handleHearthQuiz(w http.ResponseWriter, r *http.Request) {
	if !fromThisPi(r) {
		http.Error(w, "quiz answers come from the TV only", http.StatusForbidden)
		return
	}
	if s.hearth == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var req struct {
		Question string `json:"question"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	if err := s.hearth.QuizRight(ctx, req.Question); err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	s.hearthMu.Lock()
	s.hearthLast = nil // the quest moved on
	s.hearthMu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

// handleTestHearth reads the game with the address and key on the settings
// page, and says whose household it is. An empty key is the stored one,
// for the same Hearth only.
func (s *Server) handleTestHearth(w http.ResponseWriter, r *http.Request) {
	if !s.pin.allow(w, r) {
		return
	}
	var req struct {
		URL string `json:"url"`
		Key string `json:"key"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(req.URL) == "" {
		http.Error(w, "Enter Hearth's address first.", http.StatusUnprocessableEntity)
		return
	}
	if req.Key == "" && s.settings != nil {
		req.Key = s.settings.HearthKey(req.URL)
	}
	if req.Key == "" {
		http.Error(w, "Enter the key Hearth shows for a TV (Household page, Show it on the TV).", http.StatusUnprocessableEntity)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	g, err := hearth.New(hearth.Options{URL: req.URL, Key: req.Key}).Game(ctx)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"ok": true, "household": g.Household, "quests": len(g.Quests)})
}
