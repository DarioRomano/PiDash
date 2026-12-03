package pihole

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakePihole answers as Pi-hole 6 does, from its documentation's examples.
type fakePihole struct {
	mu       sync.Mutex
	password string
	twoStep  bool
	noAuth   bool
	sessions int
	logouts  int
	sid      string
	blocking map[string]any
	asked    []string
}

func (f *fakePihole) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, r.Method+" "+r.URL.RequestURI())
	w.Header().Set("Content-Type", "application/json")
	write := func(status int, body string) {
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}
	if r.URL.Path == "/api/auth" {
		switch r.Method {
		case http.MethodDelete:
			f.logouts++
			f.sid = ""
			write(204, "")
		case http.MethodPost:
			var in struct{ Password string }
			_ = json.NewDecoder(r.Body).Decode(&in)
			switch {
			case f.noAuth:
				write(200, `{"session":{"valid":true,"totp":false,"sid":null,"validity":-1,"message":"no auth for local user"}}`)
			case in.Password != f.password:
				write(401, `{"session":{"valid":false,"totp":false,"sid":null,"validity":-1,"message":"password incorrect"}}`)
			case f.twoStep:
				write(400, `{"error":{"key":"bad_request","message":"No 2FA token found in JSON payload","hint":null}}`)
			default:
				f.sessions++
				f.sid = "sid-" + string(rune('0'+f.sessions))
				write(200, `{"session":{"valid":true,"totp":false,"sid":"`+f.sid+`","csrf":"x","validity":1800,"message":"correct password"}}`)
			}
		}
		return
	}
	if !f.noAuth && (f.sid == "" || r.Header.Get("X-FTL-SID") != f.sid) {
		write(401, `{"error":{"key":"unauthorized","message":"Unauthorized","hint":null}}`)
		return
	}
	switch r.URL.Path {
	case "/api/stats/summary":
		write(200, `{"queries":{"total":7497,"blocked":3465,"percent_blocked":46.2,"unique_domains":445},"clients":{"active":10,"total":22},"gravity":{"domains_being_blocked":104756,"last_update":1725194639},"took":0.003}`)
	case "/api/dns/blocking":
		if r.Method == http.MethodPost {
			_ = json.NewDecoder(r.Body).Decode(&f.blocking)
			write(200, `{"blocking":"disabled","timer":300}`)
			return
		}
		write(200, `{"blocking":"disabled","timer":15.0,"took":0.003}`)
	case "/api/history":
		write(200, `{"history":[{"timestamp":1511820500.58,"total":2014,"cached":52,"blocked":43,"forwarded":1910},{"timestamp":1511819900.53,"total":2134,"cached":525,"blocked":413,"forwarded":1196}]}`)
	case "/api/stats/top_domains":
		if r.URL.Query().Get("blocked") != "true" {
			write(400, `{"error":{"message":"PiDash asks for blocked ones only"}}`)
			return
		}
		write(200, `{"domains":[{"domain":"ads.example.com","count":8516},{"domain":"track.example.net","count":601}],"total_queries":29160,"blocked_queries":6379}`)
	case "/api/stats/top_clients":
		write(200, `{"clients":[{"ip":"192.168.0.44","name":"raspberrypi.lan","count":5896},{"ip":"192.168.0.45","name":"","count":12}]}`)
	default:
		write(404, `{"error":{"key":"not_found","message":"Not found"}}`)
	}
}

func serve(t *testing.T, f *fakePihole) string {
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return srv.URL
}

func TestTheOverviewOfAPihole(t *testing.T) {
	f := &fakePihole{password: "app-pw"}
	// The address as copied from the browser, with /admin and a page.
	c := New(Options{URL: serve(t, f) + "/admin/index.lp", Password: "app-pw", Lists: 5})
	now := time.Unix(1_800_000_000, 0)
	c.now = func() time.Time { return now }
	o, err := c.Overview(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if o.Queries != 7497 || o.Blocked != 3465 || o.Percent != 46.2 || o.Domains != 104756 || o.Clients != 10 || o.Updated != 1725194639 {
		t.Errorf("summary: %+v", o)
	}
	if o.Blocking != "disabled" || o.Until != now.Unix()+15 {
		t.Errorf("blocking: %q until %d", o.Blocking, o.Until)
	}
	if len(o.History) != 2 || o.History[0].At != 1511819900 || o.History[0].Blocked != 413 {
		t.Errorf("history, oldest first: %+v", o.History)
	}
	if len(o.Top) != 2 || o.Top[0].Name != "ads.example.com" || len(o.Devices) != 2 || o.Devices[0].Name != "raspberrypi.lan" || o.Devices[1].Name != "192.168.0.45" {
		t.Errorf("lists: %+v %+v", o.Top, o.Devices)
	}
	// One session for everything, and again for the next look.
	if _, err := c.Overview(context.Background()); err != nil {
		t.Fatal(err)
	}
	if f.sessions != 1 {
		t.Errorf("%d sessions opened, want 1: Pi-hole has room for only so many", f.sessions)
	}
	// A session that ran out is opened anew, once.
	f.mu.Lock()
	f.sid = "expired"
	f.mu.Unlock()
	if _, err := c.Overview(context.Background()); err != nil || f.sessions != 2 {
		t.Fatalf("after the session ran out: %v, %d sessions", err, f.sessions)
	}
	c.Close(context.Background())
	if f.logouts != 1 {
		t.Error("the session was not ended")
	}
}

func TestPausingAndResumingBlocking(t *testing.T) {
	f := &fakePihole{password: "pw"}
	c := New(Options{URL: serve(t, f), Password: "pw"})
	if err := c.SetBlocking(context.Background(), false, 5*time.Minute); err != nil {
		t.Fatal(err)
	}
	if f.blocking["blocking"] != false || f.blocking["timer"] != float64(300) {
		t.Errorf("pause for five minutes sent %v", f.blocking)
	}
	if err := c.SetBlocking(context.Background(), true, 0); err != nil {
		t.Fatal(err)
	}
	if f.blocking["blocking"] != true || f.blocking["timer"] != nil {
		t.Errorf("resume sent %v", f.blocking)
	}
}

func TestWhatGoesWrongIsSaidInWords(t *testing.T) {
	ctx := context.Background()
	for _, c := range []struct {
		what string
		f    *fakePihole
		pw   string
		want string
	}{
		{"a wrong password", &fakePihole{password: "right"}, "wrong", "does not accept the password"},
		{"2-step verification", &fakePihole{password: "pw", twoStep: true}, "pw", "application password"},
	} {
		_, err := New(Options{URL: serve(t, c.f), Password: c.pw}).Overview(ctx)
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: %v", c.what, err)
		}
	}
	// Pi-hole 5 has no /api/auth.
	old := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(old.Close)
	if _, err := New(Options{URL: old.URL, Password: "x"}).Overview(ctx); err == nil || !strings.Contains(err.Error(), "older than version 6") {
		t.Errorf("Pi-hole 5: %v", err)
	}
	// One that needs no password, as for the Pi itself, is asked without a session.
	f := &fakePihole{noAuth: true}
	c := New(Options{URL: serve(t, f)})
	for i := 0; i < 2; i++ {
		if _, err := c.Overview(ctx); err != nil {
			t.Fatal(err)
		}
	}
	logins := 0
	for _, a := range f.asked {
		if strings.HasPrefix(a, "POST /api/auth") {
			logins++
		}
	}
	if logins != 1 {
		t.Errorf("signed in %d times, want once", logins)
	}
}

func TestTheMockPausesAndComesBack(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	m := &Mock{Now: func() time.Time { return now }}
	o, _ := m.Overview(context.Background())
	if o.Blocking != "enabled" || len(o.History) != 144 || o.Queries == 0 || o.Percent <= 0 {
		t.Fatalf("%+v", o)
	}
	_ = m.SetBlocking(context.Background(), false, 5*time.Minute)
	if o, _ := m.Overview(context.Background()); o.Blocking != "disabled" || o.Until != now.Add(5*time.Minute).Unix() {
		t.Fatalf("paused: %q %d", o.Blocking, o.Until)
	}
	now = now.Add(6 * time.Minute)
	if o, _ := m.Overview(context.Background()); o.Blocking != "enabled" {
		t.Fatalf("after the pause: %q", o.Blocking)
	}
}
