package hearth

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestClient(t *testing.T) {
	var gotAuth, gotEvent string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		if gotAuth != "Bearer hd_right" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/api/hearth/dashboard":
			w.Write([]byte(`{"household":"Home","questsDone":2,"quests":[{"title":"Basket brigade","progress":3,"goal":25}],"pets":{"haku":{"mood":"chill"}}}`))
		case "/api/hearth/dashboard/event":
			var b map[string]string
			_ = json.NewDecoder(r.Body).Decode(&b)
			gotEvent = b["kind"] + ":" + b["label"]
			w.Write([]byte(`{"points":2}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := New(Options{URL: srv.URL + "/", Key: " hd_right "})
	g, err := c.Game(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if g.Household != "Home" || g.QuestsDone != 2 || len(g.Quests) != 1 || g.Quests[0].Goal != 25 {
		t.Errorf("game %+v", g)
	}
	if !strings.Contains(string(g.Raw), `"haku"`) {
		t.Error("the page needs the whole answer")
	}
	if err := c.QuizRight(context.Background(), "Which year?"); err != nil || gotEvent != "tv_quiz:Which year?" {
		t.Errorf("event %q %v", gotEvent, err)
	}

	if _, err := New(Options{URL: srv.URL, Key: "hd_wrong"}).Game(context.Background()); !errors.Is(err, ErrKey) {
		t.Errorf("wrong key: %v", err)
	}
	if _, err := New(Options{URL: "http://127.0.0.1:1", Key: "hd_right"}).Game(context.Background()); err == nil || !strings.Contains(err.Error(), "did not answer") {
		t.Errorf("unreachable: %v", err)
	}
}

func TestMock(t *testing.T) {
	m := &Mock{}
	g, err := m.Game(context.Background())
	if err != nil || g.Household == "" || len(g.Quests) != 3 {
		t.Fatalf("%+v %v", g, err)
	}
	for i := 0; i < 5; i++ {
		_ = m.QuizRight(context.Background(), "q")
	}
	g, _ = m.Game(context.Background())
	if !g.Quests[1].Done {
		t.Errorf("couch quiz not done after answers: %+v", g.Quests[1])
	}
}
