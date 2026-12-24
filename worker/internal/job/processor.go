// Package job chứa logic xử lý job: chữa bài trong ảnh, và trả lời câu hỏi tiếp theo.
package job

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"time"

	"github.com/phamquanganh31101998/e-assistant/worker/internal/ai"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/queue"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/store"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/telemetry"
)

type Processor struct {
	DB          *store.DB
	Objects     *store.Objects
	AI          ai.Corrector
	Notifier    Notifier
	MaxAttempts int
	Log         *slog.Logger
}

// Notifier báo cho điện thoại khi một bài xử lý xong.
type Notifier interface {
	Notify(ctx context.Context, submissionID, title, body string)
}

// Recover đẩy lại những bài bị kẹt vì worker chết giữa chừng. limit là thời gian tối đa một job được chạy.
func (p *Processor) Recover(ctx context.Context, q *queue.Queue, limit time.Duration) error {
	requeue, failed, err := p.DB.RecoverStuck(ctx, limit)
	if err != nil {
		return fmt.Errorf("recover stuck submissions: %w", err)
	}
	for _, id := range failed {
		p.Log.Error("submission stuck too many times, giving up", "submission_id", id)
		p.notifyFailed(ctx, id)
	}
	for _, id := range requeue {
		p.Log.Warn("submission was stuck, requeueing", "submission_id", id)
		if err := q.Push(ctx, id); err != nil {
			return fmt.Errorf("requeue: %w", err) // vẫn là pending nên lượt sau sẽ thử lại
		}
	}
	return nil
}

func (p *Processor) notifyFailed(ctx context.Context, id string) {
	p.Notifier.Notify(ctx, id, "Chưa chữa được bài", "Mở app để xem lý do và gửi lại.")
}

func (p *Processor) Handle(ctx context.Context, j queue.Job) error {
	return telemetry.Job(ctx, j, func(ctx context.Context) error {
		if j.MessageID != "" {
			return p.answer(ctx, j.MessageID)
		}
		return p.correct(ctx, j.SubmissionID)
	})
}

// logger gắn mã trace vào log, để từ một dòng log mở được trace và ngược lại.
func (p *Processor) logger(ctx context.Context, key, id string) *slog.Logger {
	log := p.Log.With(key, id)
	if trace := telemetry.TraceID(ctx); trace != "" {
		log = log.With("trace_id", trace)
	}
	return log
}

func (p *Processor) answer(ctx context.Context, messageID string) error {
	log := p.logger(ctx, "message_id", messageID)
	start := time.Now()

	conv, ok, err := p.DB.ClaimMessage(ctx, messageID)
	if !ok && err == nil {
		log.Info("message already claimed or processed, skipping")
		return nil
	}
	if !ok {
		return fmt.Errorf("claim message: %w", err)
	}

	var reply ai.Answer
	var usage ai.Usage
	if err == nil {
		err = p.retry(ctx, log, func() (err error) {
			reply, usage, err = p.AI.Answer(ctx, conv)
			return err
		})
	}
	if err != nil {
		markCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return errors.Join(err, p.DB.MarkMessageFailed(markCtx, messageID, err.Error()))
	}
	if err := p.DB.SaveAnswer(ctx, messageID, reply, usage); err != nil {
		return fmt.Errorf("save answer: %w", err)
	}
	log.Info("message answered", "on_topic", reply.OnTopic, "model", usage.Model,
		"input_tokens", usage.InputTokens, "output_tokens", usage.OutputTokens,
		"duration_ms", time.Since(start).Milliseconds())
	return nil
}

func (p *Processor) correct(ctx context.Context, submissionID string) error {
	log := p.logger(ctx, "submission_id", submissionID)

	sub, ok, err := p.DB.Claim(ctx, submissionID)
	if err != nil {
		return fmt.Errorf("claim: %w", err)
	}
	if !ok {
		log.Info("submission already claimed or processed, skipping")
		return nil
	}

	start := time.Now()
	result, usage, err := p.process(ctx, sub)
	if err != nil {
		log.Error("submission failed", "error", err, "duration_ms", time.Since(start).Milliseconds())
		// Dùng context riêng: vẫn ghi được trạng thái failed kể cả khi ctx đã hết hạn.
		markCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		err = errors.Join(err, p.DB.MarkFailed(markCtx, sub.ID, err.Error()))
		p.notifyFailed(context.Background(), sub.ID)
		return err
	}

	if err := telemetry.Step(ctx, "save result", func(ctx context.Context) error {
		return p.DB.SaveResult(ctx, sub.ID, p.AI.Name(), result, usage)
	}); err != nil {
		return fmt.Errorf("save result: %w", err)
	}
	log.Info("submission done",
		"provider", p.AI.Name(), "model", usage.Model,
		"input_tokens", usage.InputTokens, "output_tokens", usage.OutputTokens,
		"mistakes", len(result.Mistakes), "duration_ms", time.Since(start).Milliseconds())

	body := "Bài không có lỗi."
	if n := len(result.Mistakes); n > 0 {
		body = fmt.Sprintf("Bài có %d lỗi.", n)
	}
	p.Notifier.Notify(context.Background(), sub.ID, "Đã chữa xong", body)
	return nil
}

func (p *Processor) process(ctx context.Context, sub store.Submission) (ai.Result, ai.Usage, error) {
	var image []byte
	err := telemetry.Step(ctx, "storage get", func(ctx context.Context) (err error) {
		image, err = p.Objects.Get(ctx, sub.ImageKey)
		return err
	})
	if err != nil {
		return ai.Result{}, ai.Usage{}, fmt.Errorf("get image: %w", err)
	}

	var result ai.Result
	var usage ai.Usage
	err = p.retry(ctx, p.logger(ctx, "submission_id", sub.ID), func() (err error) {
		result, usage, err = p.AI.Correct(ctx, image, sub.ContentType, sub.Note)
		return err
	})
	return result, usage, err
}

// retry gọi AI với exponential backoff + jitter, chỉ thử lại lỗi tạm thời (429, 5xx, mạng).
func (p *Processor) retry(ctx context.Context, log *slog.Logger, call func() error) error {
	for attempt := 1; ; attempt++ {
		err := call()
		if err == nil {
			return nil
		}
		var retryable ai.RetryableError
		if !errors.As(err, &retryable) || attempt >= p.MaxAttempts {
			return fmt.Errorf("ai call: %w", err)
		}
		backoff := time.Duration(1<<attempt)*time.Second + time.Duration(rand.IntN(500))*time.Millisecond
		log.Warn("ai call failed, retrying", "attempt", attempt, "backoff", backoff, "error", err)
		select {
		case <-time.After(backoff):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}
