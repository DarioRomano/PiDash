package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/DarioRomano/PiDash/internal/hearth"
	"github.com/DarioRomano/PiDash/internal/settings"
)

// The household's game (who did what at home) is for the TV, like Hearth
// itself is for the household; so are quiz answers. The stored key goes to
// that Hearth only, and never back to the settings page.
func TestHearthIsForTheTVAndItsKeyForItself(t *testing.T) {
	s, srv, _ := newSettingsServer(t, "")
	mock := &hearth.Mock{}
	s.hearth = mock
	if rec := fromElsewhere(s, "GET", "/api/hearth", ""); rec.Code != http.StatusForbidden {
		t.Fatalf("another device asked for the game: %d", rec.Code)
	}
	if rec := fromElsewhere(s, "POST", "/api/hearth/quiz", `{"question":"q"}`); rec.Code != http.StatusForbidden {
		t.Fatalf("another device answered the quiz: %d", rec.Code)
	}
	game := func() map[string]any {
		res, err := http.Get(srv.URL + "/api/hearth")
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var g map[string]any
		_ = json.NewDecoder(res.Body).Decode(&g)
		if res.StatusCode != http.StatusOK {
			t.Fatalf("on the TV: %d", res.StatusCode)
		}
		return g
	}
	g := game()
	if g["household"] != "Maple Street" || g["pets"] == nil {
		t.Fatalf("game %v", g)
	}
	couch := func(g map[string]any) float64 { return g["quests"].([]any)[1].(map[string]any)["progress"].(float64) }
	before := couch(g)
	res, err := http.Post(srv.URL+"/api/hearth/quiz", "application/json", strings.NewReader(`{"question":"Which year was this?"}`))
	if err != nil || res.StatusCode != http.StatusNoContent {
		t.Fatalf("quiz: %v %v", res, err)
	}
	res.Body.Close()
	if after := couch(game()); after != before+1 {
		t.Fatalf("the quiz answer did not move the quest on (shown from the cache?): %v -> %v", before, after)
	}

	// The settings test: the stored key for the same address only.
	var mu sync.Mutex
	var keys []string
	home := func() *httptest.Server {
		h := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			keys = append(keys, strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
			mu.Unlock()
			_, _ = io.WriteString(w, `{"household":"Home","quests":[{},{},{}]}`)
		}))
		t.Cleanup(h.Close)
		return h
	}
	own, other := home(), home()
	if err := s.settings.Save(settings.Update{Hearth: &settings.Hearth{URL: own.URL, Key: "hd_SECRETKEY", Cats: true}}); err != nil {
		t.Fatal(err)
	}
	if cfg, _ := s.settings.Effective(); cfg.Hearth.Key != "hd_SECRETKEY" || cfg.Hearth.NoCats {
		t.Fatalf("saved %+v", cfg.Hearth)
	}
	if rec := fromElsewhere(s, "POST", "/api/settings/test-hearth", `{"url":"`+own.URL+`/"}`); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"household":"Home"`) {
		t.Fatalf("own Hearth: %d %s", rec.Code, rec.Body)
	}
	if rec := fromElsewhere(s, "POST", "/api/settings/test-hearth", `{"url":"`+other.URL+`"}`); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("another Hearth got a key: %d", rec.Code)
	}
	mu.Lock()
	if len(keys) != 1 || keys[0] != "hd_SECRETKEY" {
		t.Fatalf("keys sent: %q", keys)
	}
	mu.Unlock()
	// Saving the page again with the key left empty keeps it; the page never sees it.
	if err := s.settings.Save(settings.Update{Hearth: &settings.Hearth{URL: own.URL, Cats: false}}); err != nil {
		t.Fatal(err)
	}
	if cfg, _ := s.settings.Effective(); cfg.Hearth.Key != "hd_SECRETKEY" || !cfg.Hearth.NoCats {
		t.Fatalf("after saving without the key: %+v", cfg.Hearth)
	}
	rec := fromElsewhere(s, "GET", "/api/settings", "")
	if strings.Contains(rec.Body.String(), "hd_SECRETKEY") || !strings.Contains(rec.Body.String(), `"keySet":true`) {
		t.Fatalf("the settings page: %s", rec.Body)
	}
}
