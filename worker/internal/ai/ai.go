// Package ai định nghĩa interface chung cho các AI provider và kiểu kết quả chữa bài.
package ai

import "context"

// Corrector là interface chung: đổi OpenAI ↔ Gemini ↔ mock chỉ cần một implementation mới.
type Corrector interface {
	Name() string
	Correct(ctx context.Context, image []byte, contentType string) (Result, Usage, error)
}

type Result struct {
	OriginalText    string    `json:"original_text"`
	Mistakes        []Mistake `json:"mistakes"`
	OverallFeedback string    `json:"overall_feedback"`
	Lessons         []Lesson  `json:"lessons"`
}

type Mistake struct {
	Original    string `json:"original"`
	Corrected   string `json:"corrected"`
	Type        string `json:"type"`
	Explanation string `json:"explanation"`
}

type Lesson struct {
	Title    string   `json:"title"`
	Rule     string   `json:"rule"`
	Examples []string `json:"examples"`
}

type Usage struct {
	Model        string
	InputTokens  int
	OutputTokens int
}

// ResultSchema là JSON Schema gửi cho model (structured output) để đảm bảo đầu ra đúng định dạng.
var ResultSchema = map[string]any{
	"type":                 "object",
	"additionalProperties": false,
	"required":             []string{"original_text", "mistakes", "overall_feedback", "lessons"},
	"properties": map[string]any{
		"original_text": map[string]any{"type": "string", "description": "Toàn bộ văn bản tiếng Anh đọc được từ ảnh"},
		"mistakes": map[string]any{
			"type": "array",
			"items": map[string]any{
				"type":                 "object",
				"additionalProperties": false,
				"required":             []string{"original", "corrected", "type", "explanation"},
				"properties": map[string]any{
					"original":    map[string]any{"type": "string"},
					"corrected":   map[string]any{"type": "string"},
					"type":        map[string]any{"type": "string", "enum": []string{"grammar", "vocabulary", "spelling", "punctuation", "word_order", "style"}},
					"explanation": map[string]any{"type": "string"},
				},
			},
		},
		"overall_feedback": map[string]any{"type": "string"},
		"lessons": map[string]any{
			"type": "array",
			"items": map[string]any{
				"type":                 "object",
				"additionalProperties": false,
				"required":             []string{"title", "rule", "examples"},
				"properties": map[string]any{
					"title":    map[string]any{"type": "string"},
					"rule":     map[string]any{"type": "string"},
					"examples": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
				},
			},
		},
	},
}
