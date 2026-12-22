package ai

import (
	"context"
	"strings"
	"time"
)

// Mock trả về kết quả cố định, không gọi API thật: chạy stack và CI mà không tốn tiền.
type Mock struct{ Delay time.Duration }

func (Mock) Name() string { return "mock" }

func (m Mock) wait(ctx context.Context) error {
	select {
	case <-time.After(m.Delay): // giả lập độ trễ của LLM
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Mock coi mọi yêu cầu có chữ "bitcoin" là ngoài chủ đề, để thử được giao diện từ chối.
func mockReply(text string) Answer {
	if strings.Contains(strings.ToLower(text), "bitcoin") {
		return Answer{Reply: Refusal}
	}
	return Answer{OnTopic: true, Reply: "Đây là câu trả lời mẫu (AI mock) cho: " + text}
}

func (m Mock) Answer(ctx context.Context, c Conversation) (Answer, Usage, error) {
	if err := m.wait(ctx); err != nil {
		return Answer{}, Usage{}, err
	}
	return mockReply(c.Question), Usage{Model: "mock"}, nil
}

func (m Mock) Correct(ctx context.Context, _ []byte, _, note string) (Result, Usage, error) {
	if err := m.wait(ctx); err != nil {
		return Result{}, Usage{}, err
	}
	reply := Answer{OnTopic: true}
	if note != "" {
		reply = mockReply(note)
	}
	return Result{
		NoteOnTopic:  reply.OnTopic,
		NoteReply:    reply.Reply,
		OriginalText: "1. She likes music.\n2. Yesterday I go to school and meet my friend. We were happy.",
		Mistakes: []Mistake{
			{Original: "I go", Corrected: "I went", Type: "grammar", Explanation: "Có 'Yesterday' nên dùng thì quá khứ đơn."},
			{Original: "meet", Corrected: "met", Type: "grammar", Explanation: "Động từ thứ hai cũng phải chia quá khứ."},
		},
		Lessons: []Lesson{{
			Title:    "Thì quá khứ đơn (Past Simple)",
			Rule:     "Dùng cho hành động đã kết thúc trong quá khứ; dấu hiệu: yesterday, last week, ago...",
			Examples: []string{"I went to school yesterday.", "She met her friend last week."},
		}},
	}, Usage{Model: "mock"}, nil
}
