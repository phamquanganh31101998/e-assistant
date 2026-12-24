package telemetry

import (
	"strings"

	"github.com/phamquanganh31101998/e-assistant/worker/internal/ai"
)

// price là giá (USD) cho 1 triệu token, lấy ngày 2026-12-24 từ https://developers.openai.com/api/docs/pricing
// Chỉ là ước tính: không trừ phần được giảm giá nhờ cache. Số chính xác xem ở trang Usage của OpenAI.
type price struct{ input, output float64 }

var prices = map[string]price{
	"gpt-6-luna":  {0.10, 0.50},
	"gpt-4o-mini": {0.15, 0.60},
}

// cost trả false nếu chưa biết giá của model, để không ghi nhầm là miễn phí.
func cost(u ai.Usage) (float64, bool) {
	for name, p := range prices {
		// OpenAI trả về tên kèm ngày, vd gpt-4o-mini-2024-07-18. gpt-6-luna-pro thì là model khác, giá khác.
		if u.Model == name || strings.HasPrefix(u.Model, name+"-20") {
			return (float64(u.InputTokens)*p.input + float64(u.OutputTokens)*p.output) / 1e6, true
		}
	}
	return 0, false
}
