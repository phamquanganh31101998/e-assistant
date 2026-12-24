// Package queue đọc job từ Redis list (API đẩy vào bằng LPUSH, worker lấy ra bằng BRPOP).
package queue

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/redis/go-redis/v9"
)

// ErrEmpty nghĩa là hết thời gian chờ mà queue vẫn rỗng.
var ErrEmpty = errors.New("queue empty")

type Job struct {
	SubmissionID string `json:"submissionId"`
	MessageID    string `json:"messageId"` // rỗng: job chữa bài; có giá trị: job trả lời câu hỏi
	EnqueuedAt   string `json:"enqueuedAt"`
	Traceparent  string `json:"traceparent,omitempty"` // để ghi tiếp vào trace của API
}

type Queue struct {
	rdb  *redis.Client
	name string
}

func New(ctx context.Context, url, name string) (*Queue, error) {
	opts, err := redis.ParseURL(url)
	if err != nil {
		return nil, err
	}
	rdb := redis.NewClient(opts)
	if err := rdb.Ping(ctx).Err(); err != nil {
		return nil, err
	}
	return &Queue{rdb: rdb, name: name}, nil
}

func (q *Queue) Close() error { return q.rdb.Close() }

// Push đẩy lại job chữa bài.
func (q *Queue) Push(ctx context.Context, submissionID string) error {
	data, err := json.Marshal(Job{SubmissionID: submissionID, EnqueuedAt: time.Now().UTC().Format(time.RFC3339)})
	if err != nil {
		return err
	}
	return q.rdb.LPush(ctx, q.name, data).Err()
}

// Pop chờ tối đa `wait` để lấy một job.
// Lưu ý: BRPOP xoá job khỏi queue ngay khi lấy ra, nên worker chết giữa chừng sẽ làm mất job.
// Processor.Recover tìm những bài bị kẹt như vậy trong database và đẩy lại.
func (q *Queue) Pop(ctx context.Context, wait time.Duration) (Job, error) {
	res, err := q.rdb.BRPop(ctx, wait, q.name).Result()
	if errors.Is(err, redis.Nil) {
		return Job{}, ErrEmpty
	}
	if err != nil {
		return Job{}, err
	}
	var job Job
	if err := json.Unmarshal([]byte(res[1]), &job); err != nil {
		return Job{}, err
	}
	return job, nil
}
