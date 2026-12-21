package ai

import (
	"context"
	"time"
)

// Mock trả về kết quả cố định, không gọi API thật: chạy stack và CI mà không tốn tiền.
type Mock struct{ Delay time.Duration }

func (Mock) Name() string { return "mock" }

func (m Mock) Correct(ctx context.Context, _ []byte, _ string) (Result, Usage, error) {
	select {
	case <-time.After(m.Delay): // giả lập độ trễ của LLM
	case <-ctx.Done():
		return Result{}, Usage{}, ctx.Err()
	}
	return Result{
		OriginalText: "Yesterday I go to school and meet my friend.",
		Mistakes: []Mistake{
			{Original: "I go", Corrected: "I went", Type: "grammar", Explanation: "Có 'Yesterday' nên dùng thì quá khứ đơn."},
			{Original: "meet", Corrected: "met", Type: "grammar", Explanation: "Động từ thứ hai cũng phải chia quá khứ."},
		},
		OverallFeedback: "Câu rõ ý, cần chú ý chia thì quá khứ khi có trạng từ chỉ thời gian quá khứ.",
		Lessons: []Lesson{{
			Title:    "Thì quá khứ đơn (Past Simple)",
			Rule:     "Dùng cho hành động đã kết thúc trong quá khứ; dấu hiệu: yesterday, last week, ago...",
			Examples: []string{"I went to school yesterday.", "She met her friend last week."},
		}},
	}, Usage{Model: "mock"}, nil
}
