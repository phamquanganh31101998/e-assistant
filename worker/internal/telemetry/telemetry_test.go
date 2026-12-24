package telemetry

import (
	"context"
	"errors"
	"log/slog"
	"math"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	dto "github.com/prometheus/client_model/go"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"

	"github.com/phamquanganh31101998/e-assistant/worker/internal/ai"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/queue"
)

func TestCost(t *testing.T) {
	for _, tc := range []struct {
		model string
		want  float64
		known bool
	}{
		{"gpt-6-luna", 0.60, true},
		{"gpt-6-luna-2026-09-01", 0.60, true},
		{"gpt-6-luna-pro", 0, false}, // model khác, giá khác
		{"mock", 0, false},
	} {
		got, known := cost(ai.Usage{Model: tc.model, InputTokens: 1e6, OutputTokens: 1e6})
		if known != tc.known || math.Abs(got-tc.want) > 1e-9 {
			t.Errorf("%s: %v %v, mong đợi %v %v", tc.model, got, known, tc.want, tc.known)
		}
	}
}

func count(t *testing.T, o prometheus.Observer) uint64 {
	t.Helper()
	var m dto.Metric
	if err := o.(prometheus.Metric).Write(&m); err != nil {
		t.Fatal(err)
	}
	return m.GetHistogram().GetSampleCount()
}

type brokenAI struct{ ai.Mock }

func (brokenAI) Correct(context.Context, []byte, string, string) (ai.Result, ai.Usage, error) {
	return ai.Result{}, ai.Usage{}, errors.New("hỏng")
}

// Trace của API đi theo job tới tận lượt gọi AI, và lỗi được đếm đúng chỗ.
func TestJobContinuesTraceAndCountsFailure(t *testing.T) {
	spans := tracetest.NewSpanRecorder()
	setProvider(sdktrace.WithSpanProcessor(spans))
	jobsBefore, callsBefore := count(t, jobDuration.WithLabelValues(Correct, failed)), count(t, aiDuration.WithLabelValues(Correct, failed))

	const traceID = "0af7651916cd43dd8448eb211c80319c"
	job := queue.Job{SubmissionID: "s1", EnqueuedAt: time.Now().Format(time.RFC3339), Traceparent: "00-" + traceID + "-b7ad6b7169203331-01"}
	provider := Observe(brokenAI{}, slog.Default())
	err := Job(context.Background(), job, func(ctx context.Context) error {
		if got := TraceID(ctx); got != traceID {
			t.Errorf("trace id = %q", got)
		}
		_, _, err := provider.Correct(ctx, nil, "", "")
		return err
	})
	if err == nil {
		t.Fatal("lỗi phải được trả lại cho nơi gọi")
	}

	ended := spans.Ended()
	if len(ended) != 2 || ended[0].Name() != "ai correct" || ended[1].Name() != "job correct" {
		t.Fatalf("spans = %v", ended)
	}
	if ended[0].SpanContext().TraceID().String() != traceID || ended[0].Parent().SpanID() != ended[1].SpanContext().SpanID() {
		t.Error("lượt gọi AI phải nằm trong job, cùng trace với API")
	}
	if n := count(t, jobDuration.WithLabelValues(Correct, failed)) - jobsBefore; n != 1 {
		t.Errorf("đếm %d job lỗi", n)
	}
	if n := count(t, aiDuration.WithLabelValues(Correct, failed)) - callsBefore; n != 1 {
		t.Errorf("đếm %d lượt gọi AI lỗi", n)
	}
}

func TestJobWithoutTraceparent(t *testing.T) {
	setProvider()
	_ = Job(context.Background(), queue.Job{SubmissionID: "s1"}, func(ctx context.Context) error {
		if TraceID(ctx) == "" {
			t.Error("job được đẩy lại không có trace cũ thì phải bắt đầu trace mới")
		}
		return nil
	})
}
