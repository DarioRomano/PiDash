// Package hearth reads a household's game from a Hearth server (shopping
// lists and recipes on the household's NAS) and tells it what happened on
// the TV: the week's quests, who did what, and how the household's cats,
// Haku and Milo, are doing. Right answers in the photo quiz count towards
// the quests.
//
// Hearth gives a TV a key of its own (Household page, "Show it on the TV"),
// which can read the game and report photo-quiz answers, and nothing else.
package hearth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Options say where Hearth is and which key the TV has.
type Options struct {
	// URL is Hearth's address, as opened in a browser.
	URL string
	// Key is the TV's key, starting with "hd_".
	Key string
}

// Quest is one of the week's shared quests.
type Quest struct {
	Title    string   `json:"title"`
	Desc     string   `json:"desc"`
	Progress int      `json:"progress"`
	Goal     int      `json:"goal"`
	Done     bool     `json:"done"`
	Pets     []string `json:"pets"`
	Treat    string   `json:"treat"`
}

// Game is what the TV shows of the household's game. It is passed on to
// the page as Hearth sends it; only what the server itself needs is read.
type Game struct {
	Household  string          `json:"household"`
	Quests     []Quest         `json:"quests"`
	QuestsDone int             `json:"questsDone"`
	Raw        json.RawMessage `json:"-"`
}

// Client is one Hearth server.
type Client struct {
	base string
	key  string
	http *http.Client
}

// New returns a client for the Hearth at o.URL.
func New(o Options) *Client {
	return &Client{
		base: strings.TrimRight(strings.TrimSpace(o.URL), "/"),
		key:  strings.TrimSpace(o.Key),
		http: &http.Client{Timeout: 15 * time.Second},
	}
}

// ErrKey is returned when Hearth does not know the key (or it was replaced).
var ErrKey = errors.New("Hearth did not accept the key. Make a new one on Hearth's Household page (Show it on the TV)")

func (c *Client) do(ctx context.Context, method, path string, body any) ([]byte, error) {
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, r)
	if err != nil {
		return nil, fmt.Errorf("Hearth's address is not right: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+c.key)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("Hearth did not answer at %s. Is the NAS on, and the address right?", c.base)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	switch {
	case res.StatusCode == http.StatusUnauthorized:
		return nil, ErrKey
	case res.StatusCode == http.StatusNotFound:
		return nil, fmt.Errorf("%s does not look like a Hearth server (or is too old for a TV)", c.base)
	case res.StatusCode >= 300:
		return nil, fmt.Errorf("Hearth answered %d", res.StatusCode)
	}
	return data, nil
}

// Game reads the household's game.
func (c *Client) Game(ctx context.Context) (Game, error) {
	data, err := c.do(ctx, http.MethodGet, "/api/hearth/dashboard", nil)
	if err != nil {
		return Game{}, err
	}
	var g Game
	if err := json.Unmarshal(data, &g); err != nil {
		return Game{}, fmt.Errorf("Hearth's answer was not understood: %w", err)
	}
	g.Raw = data
	return g, nil
}

// QuizRight tells Hearth a photo-quiz question was answered right on the TV.
func (c *Client) QuizRight(ctx context.Context, question string) error {
	if len(question) > 200 {
		question = question[:200]
	}
	_, err := c.do(ctx, http.MethodPost, "/api/hearth/dashboard/event", map[string]string{"kind": "tv_quiz", "label": question})
	return err
}
