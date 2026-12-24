// Package telemetry gom metrics (số đo cho Prometheus) và trace (đường đi của từng job) của worker.
package telemetry

import (
	"net/http"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

// Bucket theo giây, trải rộng vì một lượt gọi AI mất từ một tới vài chục giây.
var seconds = []float64{0.1, 0.5, 1, 2, 5, 10, 20, 30, 60, 90, 120, 300, 600}

var (
	jobDuration = promauto.NewHistogramVec(prometheus.HistogramOpts{
		Name: "job_duration_seconds", Help: "Time to process a job", Buckets: seconds,
	}, []string{"kind", "outcome"})
	jobWait = promauto.NewHistogramVec(prometheus.HistogramOpts{
		Name: "job_wait_seconds", Help: "Time a job spent in the queue", Buckets: seconds,
	}, []string{"kind"})
	aiDuration = promauto.NewHistogramVec(prometheus.HistogramOpts{
		Name: "ai_request_duration_seconds", Help: "Time of each AI call, retries counted separately", Buckets: seconds,
	}, []string{"operation", "outcome"})
	aiTokens = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "ai_tokens_total", Help: "Tokens used",
	}, []string{"model", "direction"})
	aiCost = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "ai_cost_usd_total", Help: "Estimated cost of AI calls, from the prices in cost.go",
	}, []string{"model"})
)

// Tạo sẵn các nhãn với giá trị 0. Nếu không, lỗi đầu tiên làm số đo nhảy từ "chưa có" lên 1,
// và Prometheus không tính đó là tăng.
func init() {
	for _, kind := range []string{Correct, Answer} {
		jobWait.WithLabelValues(kind)
		for _, outcome := range []string{ok, failed} {
			jobDuration.WithLabelValues(kind, outcome)
			aiDuration.WithLabelValues(kind, outcome)
		}
	}
}

const (
	// Correct và Answer là hai loại job, cũng là hai kiểu gọi AI.
	Correct = "correct"
	Answer  = "answer"

	ok     = "ok"
	failed = "failed"
)

func outcome(err error) string {
	if err != nil {
		return failed
	}
	return ok
}

// MetricsHandler trả số đo cho Prometheus.
func MetricsHandler() http.Handler { return promhttp.Handler() }

func observeWait(kind, enqueuedAt string) {
	if t, err := time.Parse(time.RFC3339, enqueuedAt); err == nil {
		jobWait.WithLabelValues(kind).Observe(max(0, time.Since(t).Seconds()))
	}
}
