// Package ai định nghĩa interface chung cho các AI provider và kiểu kết quả chữa bài.
package ai

import (
	"context"
	"encoding/json"
)

// Refusal là câu trả lời cố định khi yêu cầu không liên quan tới tiếng Anh. Model chỉ quyết định
// có liên quan hay không; khi model báo là không, code bỏ phần model viết và trả về câu này.
const Refusal = "Mình chỉ hỗ trợ việc học tiếng Anh, nên không trả lời yêu cầu này. Bạn hãy hỏi về ngữ pháp, từ vựng, cách dùng câu hoặc bài làm của bạn nhé."

// Corrector là interface chung: đổi OpenAI ↔ Gemini ↔ mock chỉ cần một implementation mới.
type Corrector interface {
	Name() string
	// Correct chữa bài trong ảnh. note là yêu cầu thêm của người dùng, có thể rỗng.
	Correct(ctx context.Context, image []byte, contentType, note string) (Result, Usage, error)
	// Answer trả lời câu hỏi tiếp theo về một bài đã chữa.
	Answer(ctx context.Context, c Conversation) (Answer, Usage, error)
}

type Conversation struct {
	Correction json.RawMessage // kết quả chữa bài đã lưu
	Turns      []Turn          // các lượt hỏi đáp trước, cũ nhất trước
	Question   string
}

type Turn struct{ Question, Answer string }

type Answer struct {
	OnTopic bool   `json:"on_topic"`
	Reply   string `json:"reply"`
}

type Result struct {
	OriginalText string    `json:"original_text"`
	Mistakes     []Mistake `json:"mistakes"`
	Lessons      []Lesson  `json:"lessons"`
	NoteOnTopic  bool      `json:"note_on_topic"`
	NoteReply    string    `json:"note_reply"` // rỗng nếu người dùng không gửi yêu cầu thêm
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
	"required":             []string{"original_text", "mistakes", "lessons", "note_on_topic", "note_reply"},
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
		"note_on_topic": map[string]any{"type": "boolean"},
		"note_reply":    map[string]any{"type": "string"},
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

var answerSchema = map[string]any{
	"type":                 "object",
	"additionalProperties": false,
	"required":             []string{"on_topic", "reply"},
	"properties": map[string]any{
		"on_topic": map[string]any{"type": "boolean"},
		"reply":    map[string]any{"type": "string"},
	},
}
