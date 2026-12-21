package ai

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

// OpenAI gọi Chat Completions API bằng net/http thuần (không SDK) để thấy rõ request/response.
type OpenAI struct {
	APIKey   string
	Model    string
	BaseURL  string
	Language string
	HTTP     *http.Client
}

func NewOpenAI(apiKey, model, baseURL, language string) *OpenAI {
	return &OpenAI{APIKey: apiKey, Model: model, BaseURL: baseURL, Language: language, HTTP: &http.Client{Timeout: 120 * time.Second}}
}

func (o *OpenAI) Name() string { return "openai" }

// RetryableError đánh dấu lỗi tạm thời (429, 5xx, mạng) để worker thử lại.
type RetryableError struct{ Err error }

func (e RetryableError) Error() string { return e.Err.Error() }
func (e RetryableError) Unwrap() error { return e.Err }

func (o *OpenAI) systemPrompt() string {
	return fmt.Sprintf(`You are a friendly English teacher correcting a student's written work from a photo.
1. Transcribe all English text in the image exactly as written into original_text (keep the student's mistakes).
2. List every mistake: the original fragment, the corrected fragment, its type, and a short explanation.
3. Give overall_feedback (2-3 sentences, encouraging).
4. Derive 1-3 lessons from the most important mistakes, each with a rule and 2 example sentences.
Write explanation, overall_feedback, lesson title and rule in %s. Keep corrected text and examples in English.
If the image contains no English text, return empty arrays and say so in overall_feedback.`, o.Language)
}

func (o *OpenAI) Correct(ctx context.Context, image []byte, contentType string) (Result, Usage, error) {
	dataURL := "data:" + contentType + ";base64," + base64.StdEncoding.EncodeToString(image)
	reqBody := map[string]any{
		"model": o.Model,
		"messages": []any{
			map[string]any{"role": "system", "content": o.systemPrompt()},
			map[string]any{"role": "user", "content": []any{
				map[string]any{"type": "text", "text": "Please correct this."},
				map[string]any{"type": "image_url", "image_url": map[string]any{"url": dataURL}},
			}},
		},
		"response_format": map[string]any{
			"type":        "json_schema",
			"json_schema": map[string]any{"name": "correction", "strict": true, "schema": ResultSchema},
		},
	}
	payload, err := json.Marshal(reqBody)
	if err != nil {
		return Result{}, Usage{}, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.BaseURL+"/chat/completions", bytes.NewReader(payload))
	if err != nil {
		return Result{}, Usage{}, err
	}
	req.Header.Set("Authorization", "Bearer "+o.APIKey)
	req.Header.Set("Content-Type", "application/json")

	resp, err := o.HTTP.Do(req)
	if err != nil {
		return Result{}, Usage{}, RetryableError{fmt.Errorf("openai request: %w", err)}
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 10<<20))

	if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
		return Result{}, Usage{}, RetryableError{fmt.Errorf("openai status %d: %s", resp.StatusCode, truncate(body))}
	}
	if resp.StatusCode != http.StatusOK {
		return Result{}, Usage{}, fmt.Errorf("openai status %d: %s", resp.StatusCode, truncate(body))
	}

	var parsed struct {
		Model   string `json:"model"`
		Choices []struct {
			Message struct {
				Content *string `json:"content"`
				Refusal *string `json:"refusal"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			PromptTokens     int `json:"prompt_tokens"`
			CompletionTokens int `json:"completion_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return Result{}, Usage{}, fmt.Errorf("decode openai response: %w", err)
	}
	if len(parsed.Choices) == 0 {
		return Result{}, Usage{}, errors.New("openai returned no choices")
	}
	msg := parsed.Choices[0].Message
	if msg.Refusal != nil && *msg.Refusal != "" {
		return Result{}, Usage{}, fmt.Errorf("model refused: %s", *msg.Refusal)
	}
	if msg.Content == nil {
		return Result{}, Usage{}, errors.New("openai returned empty content")
	}

	var result Result
	if err := json.Unmarshal([]byte(*msg.Content), &result); err != nil {
		return Result{}, Usage{}, fmt.Errorf("decode correction json: %w", err)
	}
	return result, Usage{Model: parsed.Model, InputTokens: parsed.Usage.PromptTokens, OutputTokens: parsed.Usage.CompletionTokens}, nil
}

func truncate(b []byte) string {
	if len(b) > 500 {
		return string(b[:500]) + "..."
	}
	return string(b)
}
