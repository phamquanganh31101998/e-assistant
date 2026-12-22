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
)

type Processor struct {
	DB          *store.DB
	Objects     *store.Objects
	AI          ai.Corrector
	MaxAttempts int
	Log         *slog.Logger
}

func (p *Processor) Handle(ctx context.Context, j queue.Job) error {
	if j.MessageID != "" {
		return p.answer(ctx, j.MessageID)
	}
	return p.correct(ctx, j.SubmissionID)
}

func (p *Processor) answer(ctx context.Context, messageID string) error {
	log := p.Log.With("message_id", messageID)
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
	log := p.Log.With("submission_id", submissionID)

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
		return errors.Join(err, p.DB.MarkFailed(markCtx, sub.ID, err.Error()))
	}

	if err := p.DB.SaveResult(ctx, sub.ID, p.AI.Name(), result, usage); err != nil {
		return fmt.Errorf("save result: %w", err)
	}
	log.Info("submission done",
		"provider", p.AI.Name(), "model", usage.Model,
		"input_tokens", usage.InputTokens, "output_tokens", usage.OutputTokens,
		"mistakes", len(result.Mistakes), "duration_ms", time.Since(start).Milliseconds())
	return nil
}

func (p *Processor) process(ctx context.Context, sub store.Submission) (ai.Result, ai.Usage, error) {
	image, err := p.Objects.Get(ctx, sub.ImageKey)
	if err != nil {
		return ai.Result{}, ai.Usage{}, fmt.Errorf("get image: %w", err)
	}

	var result ai.Result
	var usage ai.Usage
	err = p.retry(ctx, p.Log.With("submission_id", sub.ID), func() (err error) {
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
