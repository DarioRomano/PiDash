package server

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DarioRomano/PiDash/internal/hearth"
	"github.com/DarioRomano/PiDash/internal/settings"
	"rsc.io/qr"
)

// Connecting the TV to Hearth from the Hearth app, without typing anything:
// the TV shows a code to scan (GET /api/hearth/pair, on the TV only) that
// holds the Pi's address on the home network and a one-time pairing code.
// The app scans it, makes a key for the TV on Hearth, and sends Hearth's
// address and that key here with the code (POST /api/hearth/pair). Being able
// to read the code off the TV stands in for the settings PIN.

// pairValid is how long a code on the TV can be used.
const pairValid = 10 * time.Minute

// pairMaxWrong is how many wrong codes end the one on the TV.
const pairMaxWrong = 5

type pairing struct {
	mu    sync.Mutex
	code  string
	until time.Time
	wrong int
}

// pairAlphabet leaves out letters and digits that are easily mixed up.
const pairAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

func newPairCode() string {
	b := make([]byte, 10)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = pairAlphabet[int(b[i])%len(pairAlphabet)]
	}
	return string(b)
}

// handleHearthPairCode makes a new code and returns it with the picture to
// scan, as rows of '1' (dark) and '0' (light).
func (s *Server) handleHearthPairCode(w http.ResponseWriter, r *http.Request) {
	if !fromThisPi(r) {
		http.Error(w, "the code to connect Hearth is shown on the TV only", http.StatusForbidden)
		return
	}
	addr := pairAddress()
	if addr == "" {
		http.Error(w, "This Pi isn't on a home network, so a phone can't reach it.", http.StatusServiceUnavailable)
		return
	}
	at := "http://" + net.JoinHostPort(addr, strconv.Itoa(int(s.port.Load())))
	s.pair.mu.Lock()
	s.pair.code, s.pair.until, s.pair.wrong = newPairCode(), time.Now().Add(pairValid), 0
	code := s.pair.code
	s.pair.mu.Unlock()
	text := "hearth://pair-tv?" + url.Values{"at": {at}, "code": {code}}.Encode()
	rows, err := qrRows(text)
	if err != nil {
		http.Error(w, "the code could not be made", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, struct {
		At      string   `json:"at"`
		Code    []string `json:"code"`
		Minutes int      `json:"minutes"`
	}{at, rows, int(pairValid / time.Minute)})
}

// handleHearthPair takes Hearth's address and a key for the TV from the
// Hearth app, checks them with Hearth, and saves them.
func (s *Server) handleHearthPair(w http.ResponseWriter, r *http.Request) {
	if s.settings == nil {
		http.Error(w, "settings are not available", http.StatusNotFound)
		return
	}
	var req struct {
		Code string `json:"code"`
		URL  string `json:"url"`
		Key  string `json:"key"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	if msg := s.pair.check(strings.ToUpper(strings.TrimSpace(req.Code))); msg != "" {
		http.Error(w, msg, http.StatusForbidden)
		return
	}
	req.URL, req.Key = strings.TrimSpace(req.URL), strings.TrimSpace(req.Key)
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	g, err := hearth.New(hearth.Options{URL: req.URL, Key: req.Key}).Game(ctx)
	if err != nil {
		http.Error(w, "The TV can't reach Hearth at "+req.URL+": "+err.Error(), http.StatusBadGateway)
		return
	}
	cats, stay := true, false // unless they were set otherwise before
	if cur, err := s.settings.Effective(); err == nil && cur.Hearth.URL != "" {
		cats, stay = !cur.Hearth.NoCats, cur.Hearth.CatsStay
	}
	if err := s.settings.Save(settings.Update{Hearth: &settings.Hearth{URL: req.URL, Key: req.Key, Cats: cats, Stay: stay}}); err != nil {
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}
	// Connecting it means wanting to see it: the tile comes back if it was hidden.
	if _, err := s.settings.HideTile("hearth", false); err != nil {
		s.log.Warn("could not show the Hearth tile", "err", err)
	}
	s.pair.done()
	s.log.Info("connected to Hearth from the Hearth app", "household", g.Household)
	writeJSON(w, map[string]string{"household": g.Household})
	time.AfterFunc(400*time.Millisecond, s.requestRestart)
}

// check returns why a code is not accepted, or "" when it is.
func (p *pairing) check(code string) string {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.code == "" || time.Now().After(p.until) {
		return "The code on the TV has run out. Open the Hearth settings on the TV for a new one."
	}
	if subtle.ConstantTimeCompare([]byte(code), []byte(p.code)) != 1 {
		p.wrong++
		if p.wrong >= pairMaxWrong {
			p.code = ""
		}
		return "That isn't the code on the TV. Scan it again."
	}
	return ""
}

func (p *pairing) done() {
	p.mu.Lock()
	p.code = ""
	p.mu.Unlock()
}

// pairAddress is where a phone reaches the Pi; tests set their own.
var pairAddress = homeAddress

// homeAddress is the Pi's address on the home network: its first private
// IPv4 address, or else any it has (a Tailscale address, say).
func homeAddress() string {
	ifaces, err := net.Interfaces()
	if err != nil {
		return ""
	}
	other := ""
	for _, it := range ifaces {
		if it.Flags&net.FlagLoopback != 0 || it.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, _ := it.Addrs()
		for _, a := range addrs {
			ipn, ok := a.(*net.IPNet)
			if !ok || ipn.IP.To4() == nil || ipn.IP.IsLinkLocalUnicast() {
				continue
			}
			if ipn.IP.IsPrivate() {
				return ipn.IP.String()
			}
			if other == "" {
				other = ipn.IP.String()
			}
		}
	}
	return other
}

// qrRows draws text as a code to scan, as rows of '1' (dark) and '0' (light).
func qrRows(text string) ([]string, error) {
	code, err := qr.Encode(text, qr.M)
	if err != nil {
		return nil, err
	}
	rows := make([]string, code.Size)
	for y := 0; y < code.Size; y++ {
		row := make([]byte, code.Size)
		for x := 0; x < code.Size; x++ {
			row[x] = '0'
			if code.Black(x, y) {
				row[x] = '1'
			}
		}
		rows[y] = string(row)
	}
	return rows, nil
}
