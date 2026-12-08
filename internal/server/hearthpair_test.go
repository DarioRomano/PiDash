package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

// A fake Hearth that knows one TV key.
func fakeHearth(t *testing.T) *httptest.Server {
	t.Helper()
	h := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer hd_PAIRED0123456789" {
			http.Error(w, "unknown key", http.StatusUnauthorized)
			return
		}
		_, _ = io.WriteString(w, `{"household":"Maple Street","quests":[{},{},{}]}`)
	}))
	t.Cleanup(h.Close)
	return h
}

// The TV shows a code; the Hearth app on a phone scans it and sends Hearth's
// address and a key with it. Reading the code off the TV is what lets the
// phone in, instead of the settings PIN.
func TestPairingWithTheHearthApp(t *testing.T) {
	pairAddress = func() string { return "192.168.1.50" }
	t.Cleanup(func() { pairAddress = homeAddress })
	s, _, _ := newSettingsServer(t, "1234") // a PIN is set: pairing doesn't need it
	s.port.Store(8080)
	home := fakeHearth(t)

	if rec := fromElsewhere(s, "GET", "/api/hearth/pair", ""); rec.Code != http.StatusForbidden {
		t.Fatalf("the code was shown to another device: %d", rec.Code)
	}
	// Without a code shown, nothing pairs.
	body := func(code, key string) string {
		b, _ := json.Marshal(map[string]string{"code": code, "url": home.URL, "key": key})
		return string(b)
	}
	if rec := fromElsewhere(s, "POST", "/api/hearth/pair", body("ANYTHING", "hd_PAIRED0123456789")); rec.Code != http.StatusForbidden {
		t.Fatalf("paired without a code on the TV: %d", rec.Code)
	}

	// On the TV.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/api/hearth/pair", nil)
	req.RemoteAddr = "127.0.0.1:40000"
	s.mux.ServeHTTP(rec, req)
	var shown struct {
		At      string   `json:"at"`
		Code    []string `json:"code"`
		Minutes int      `json:"minutes"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &shown); err != nil || rec.Code != http.StatusOK {
		t.Fatalf("code on the TV: %d %s", rec.Code, rec.Body)
	}
	if shown.At != "http://192.168.1.50:8080" || len(shown.Code) < 21 || shown.Minutes != 10 {
		t.Fatalf("shown %+v", shown)
	}
	code := s.pair.code
	if len(code) != 10 || strings.ContainsAny(code, "01IO") {
		t.Fatalf("code %q", code)
	}
	// What the picture holds is what the app reads.
	text := "hearth://pair-tv?" + url.Values{"at": {shown.At}, "code": {code}}.Encode()
	if rows, _ := qrRows(text); strings.Join(rows, "") != strings.Join(shown.Code, "") {
		t.Fatal("the picture doesn't hold the address and code")
	}

	// A wrong code, and a key Hearth doesn't know: nothing is saved.
	if rec := fromElsewhere(s, "POST", "/api/hearth/pair", body("WRONGCODE2", "hd_PAIRED0123456789")); rec.Code != http.StatusForbidden {
		t.Fatalf("wrong code: %d", rec.Code)
	}
	if rec := fromElsewhere(s, "POST", "/api/hearth/pair", body(strings.ToLower(code), "hd_NOTKNOWN0000000")); rec.Code != http.StatusBadGateway {
		t.Fatalf("unknown key: %d %s", rec.Code, rec.Body)
	}
	if cfg, _ := s.settings.Effective(); cfg.Hearth.URL != "" {
		t.Fatalf("saved before Hearth said yes: %+v", cfg.Hearth)
	}

	// The right code (as typed, in any case) and a good key: saved, and the code is used up.
	if _, err := s.settings.HideTile("hearth", true); err != nil {
		t.Fatal(err)
	}
	rec = fromElsewhere(s, "POST", "/api/hearth/pair", body(strings.ToLower(code), "hd_PAIRED0123456789"))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"household":"Maple Street"`) {
		t.Fatalf("pairing: %d %s", rec.Code, rec.Body)
	}
	cfg, _ := s.settings.Effective()
	if cfg.Hearth.URL != home.URL || cfg.Hearth.Key != "hd_PAIRED0123456789" || cfg.Hearth.NoCats {
		t.Fatalf("saved %+v", cfg.Hearth)
	}
	for _, hidden := range cfg.Display.HiddenTiles {
		if hidden == "hearth" {
			t.Fatal("the Hearth tile stayed hidden")
		}
	}
	if rec := fromElsewhere(s, "POST", "/api/hearth/pair", body(code, "hd_PAIRED0123456789")); rec.Code != http.StatusForbidden {
		t.Fatalf("a used code worked again: %d", rec.Code)
	}
}

func TestPairingCodesRunOut(t *testing.T) {
	var p pairing
	p.code, p.until = "ABCDEFGHJK", time.Now().Add(time.Minute)
	for i := 0; i < pairMaxWrong; i++ {
		if p.check("WRONGWRONG") == "" {
			t.Fatal("a wrong code was taken")
		}
	}
	if p.check("ABCDEFGHJK") == "" {
		t.Fatal("still open after too many wrong codes")
	}
	p.code, p.until = "ABCDEFGHJK", time.Now().Add(-time.Second)
	if !strings.Contains(p.check("ABCDEFGHJK"), "run out") {
		t.Fatal("an old code was taken")
	}
}
