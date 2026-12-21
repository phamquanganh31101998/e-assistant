// Package job chứa logic xử lý một submission: lấy ảnh, gọi AI, lưu kết quả.
package job

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"time"

	"github.com/phamquanganh31101998/e-assistant/worker/internal/ai"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/store"
)

type Processor struct {
	DB          *store.DB
	Objects     *store.Objects
	AI          ai.Corrector
	MaxAttempts int
	Log         *slog.Logger
}

func (p *Processor) Handle(ctx context.Context, submissionID string) error {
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

	// Retry với exponential backoff + jitter, chỉ cho lỗi tạm thời (429, 5xx, mạng).
	var lastErr error
	for attempt := 1; attempt <= p.MaxAttempts; attempt++ {
		result, usage, err := p.AI.Correct(ctx, image, sub.ContentType)
		if err == nil {
			return result, usage, nil
		}
		lastErr = err
		var retryable ai.RetryableError
		if !errors.As(err, &retryable) || attempt == p.MaxAttempts {
			break
		}
		backoff := time.Duration(1<<attempt)*time.Second + time.Duration(rand.IntN(500))*time.Millisecond
		p.Log.Warn("ai call failed, retrying", "submission_id", sub.ID, "attempt", attempt, "backoff", backoff, "error", err)
		select {
		case <-time.After(backoff):
		case <-ctx.Done():
			return ai.Result{}, ai.Usage{}, ctx.Err()
		}
	}
	return ai.Result{}, ai.Usage{}, fmt.Errorf("ai correct: %w", lastErr)
}
