package hearth

import (
	"context"
	"encoding/json"
	"sync"
)

// Mock is a Hearth for development (-mock): a household with a lively week.
type Mock struct {
	mu   sync.Mutex
	quiz int
}

// Game returns the mock household's game; quiz answers move its TV quest on.
func (m *Mock) Game(context.Context) (Game, error) {
	m.mu.Lock()
	quiz := m.quiz
	m.mu.Unlock()
	progress := min(3+quiz, 8)
	g := map[string]any{
		"household": "Maple Street", "weekStart": "2026-12-07", "questsDone": 4, "tv": true, "totalPoints": 312,
		"recap": map[string]any{"week": "the week of 30 Nov", "dinners": 6, "everyday": 4, "treats": 1, "cooked": 5, "bought": 23,
			"points": 188, "paws": 31, "star": "Sam", "starPoints": 74},
		"members": []map[string]any{
			{"id": "a", "name": "Alex", "xp": 140, "level": 3, "title": "Sunbeam finder", "levelFrom": 90, "levelTo": 180, "weekPoints": 64, "days": []int{12, 20, 32, 0, 0, 0, 0}, "streak": 3},
			{"id": "s", "name": "Sam", "xp": 96, "level": 3, "title": "Sunbeam finder", "levelFrom": 90, "levelTo": 180, "weekPoints": 51, "days": []int{20, 9, 22, 0, 0, 0, 0}, "streak": 2},
			{"id": "l", "name": "Lou", "xp": 41, "level": 2, "title": "Box inspector", "levelFrom": 30, "levelTo": 90, "weekPoints": 23, "days": []int{4, 11, 8, 0, 0, 0, 0}, "streak": 1},
		},
		"quests": []map[string]any{
			{"id": "basket", "title": "Basket brigade", "desc": "Tick off 25 things on your lists, together.", "progress": 25, "goal": 25, "done": true, "pets": []string{"milo"}, "treat": "a crinkly paper bag to dive into"},
			{"id": "couch", "title": "Couch quiz", "desc": "Answer 8 photo-quiz questions right on the TV.", "progress": progress, "goal": 8, "done": progress >= 8, "pets": []string{"milo"}, "treat": "a laser-dot chase"},
			{"id": "chef", "title": "Chef's week", "desc": "Cook 3 recipes from the book.", "progress": 1, "goal": 3, "pets": []string{"milo"}, "treat": "a few bits of chicken"},
		},
		// Bought with paw points: Milo's bow tie and Haku's bell collar.
		"wardrobe": map[string]any{"milo": map[string]string{"outfit": "bowtie"}, "haku": map[string]string{"outfit": "bell", "toy": "yarn"}},
		"pets": map[string]any{
			"haku": map[string]any{"name": "Haku", "mood": "chill", "line": "Haku is chilling in a sunbeam, one paw stretched out.", "happiness": 72, "treats": 3, "fan": "Alex"},
			"milo": map[string]any{"name": "Milo", "mood": "zoomies", "line": "Milo has the zoomies and is chasing Haku around the flat.", "happiness": 88, "treats": 5, "fan": "Sam"},
		},
		"toys": []map[string]any{
			{"id": "drum", "pet": "haku", "name": "Bongo drum", "treats": 1, "unlocked": true},
			{"id": "cushion", "pet": "haku", "name": "Sunny cushion", "treats": 3, "unlocked": true},
			{"id": "feather", "pet": "milo", "name": "Feather wand", "treats": 1, "unlocked": true},
			{"id": "tree", "pet": "milo", "name": "Climbing tree", "treats": 3, "unlocked": true},
			{"id": "tunnel", "pet": "milo", "name": "Crinkle tunnel", "treats": 6, "unlocked": false},
		},
		"achievements": []map[string]any{},
		"feed": []map[string]any{
			{"who": "Sam", "kind": "bought", "label": "oat milk", "points": 2, "at": "2026-12-09T18:02:00Z"},
			{"who": "Alex", "kind": "cooked", "label": "Red lentil dal", "points": 15, "at": "2026-12-09T17:40:00Z"},
			{"who": "Lou", "kind": "bongo", "label": "Haku", "points": 1, "at": "2026-12-09T17:31:00Z"},
		},
	}
	data, _ := json.Marshal(g)
	var out Game
	_ = json.Unmarshal(data, &out)
	out.Raw = data
	return out, nil
}

// QuizRight counts a right answer.
func (m *Mock) QuizRight(context.Context, string) error {
	m.mu.Lock()
	m.quiz++
	m.mu.Unlock()
	return nil
}
