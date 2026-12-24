package telemetry

import (
	"context"
	"log/slog"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"

	"github.com/phamquanganh31101998/e-assistant/worker/internal/ai"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/queue"
)

// Job đo và ghi trace cho cả quá trình xử lý một job.
func Job(ctx context.Context, j queue.Job, run func(context.Context) error) error {
	kind := Correct
	if j.MessageID != "" {
		kind = Answer
	}
	observeWait(kind, j.EnqueuedAt)

	ctx, span := tracer.Start(parent(ctx, j.Traceparent), "job "+kind,
		trace.WithSpanKind(trace.SpanKindConsumer),
		trace.WithAttributes(attribute.String("submission.id", j.SubmissionID)))
	start := time.Now()
	err := run(ctx)
	jobDuration.WithLabelValues(kind, outcome(err)).Observe(time.Since(start).Seconds())
	end(span, err)
	return err
}

// observed bọc một AI provider để đo mọi lượt gọi, kể cả từng lần thử lại.
type observed struct {
	ai.Corrector
	log *slog.Logger
}

// Observe đo provider bất kỳ mà provider không cần biết về metrics.
func Observe(c ai.Corrector, log *slog.Logger) ai.Corrector { return observed{c, log} }

func (o observed) Correct(ctx context.Context, image []byte, contentType, note string) (r ai.Result, u ai.Usage, err error) {
	err = o.call(ctx, Correct, func(ctx context.Context) (ai.Usage, error) {
		r, u, err = o.Corrector.Correct(ctx, image, contentType, note)
		return u, err
	})
	return r, u, err
}

func (o observed) Answer(ctx context.Context, c ai.Conversation) (a ai.Answer, u ai.Usage, err error) {
	err = o.call(ctx, Answer, func(ctx context.Context) (ai.Usage, error) {
		a, u, err = o.Corrector.Answer(ctx, c)
		return u, err
	})
	return a, u, err
}

func (o observed) call(ctx context.Context, operation string, run func(context.Context) (ai.Usage, error)) error {
	ctx, span := tracer.Start(ctx, "ai "+operation, trace.WithSpanKind(trace.SpanKindClient),
		trace.WithAttributes(attribute.String("gen_ai.provider.name", o.Name())))
	start := time.Now()
	usage, err := run(ctx)
	aiDuration.WithLabelValues(operation, outcome(err)).Observe(time.Since(start).Seconds())

	if err == nil {
		span.SetAttributes(attribute.String("gen_ai.response.model", usage.Model),
			attribute.Int("gen_ai.usage.input_tokens", usage.InputTokens),
			attribute.Int("gen_ai.usage.output_tokens", usage.OutputTokens))
		o.count(usage)
	}
	end(span, err)
	return err
}

func (o observed) count(u ai.Usage) {
	aiTokens.WithLabelValues(u.Model, "input").Add(float64(u.InputTokens))
	aiTokens.WithLabelValues(u.Model, "output").Add(float64(u.OutputTokens))
	if usd, known := cost(u); known {
		aiCost.WithLabelValues(u.Model).Add(usd)
	} else if u.InputTokens > 0 {
		o.log.Warn("unknown model price, cost not counted; add it to telemetry/cost.go", "model", u.Model)
	}
}
