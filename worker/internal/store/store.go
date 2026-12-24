// Package store gom phần truy cập Postgres và object storage (S3 API).
package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"

	"github.com/phamquanganh31101998/e-assistant/worker/internal/ai"
)

type Submission struct {
	ID          string
	ImageKey    string
	ContentType string
	Note        string
	Attempts    int
}

type DB struct{ pool *pgxpool.Pool }

func NewDB(ctx context.Context, url string) (*DB, error) {
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}
	return &DB{pool: pool}, nil
}

func (d *DB) Close() { d.pool.Close() }

// Claim chuyển submission từ pending → processing một cách nguyên tử.
// Trả về ok=false nếu job đã được worker khác nhận hoặc đã xử lý (idempotency).
func (d *DB) Claim(ctx context.Context, id string) (Submission, bool, error) {
	var s Submission
	err := d.pool.QueryRow(ctx, `
		UPDATE submissions
		   SET status = 'processing', attempts = attempts + 1, updated_at = now()
		 WHERE id = $1 AND status = 'pending'
		RETURNING id, image_key, content_type, COALESCE(note, ''), attempts`, id,
	).Scan(&s.ID, &s.ImageKey, &s.ContentType, &s.Note, &s.Attempts)
	if errors.Is(err, pgx.ErrNoRows) {
		return s, false, nil
	}
	return s, err == nil, err
}

// SaveResult lưu kết quả và đánh dấu done trong cùng một transaction.
func (d *DB) SaveResult(ctx context.Context, id, provider string, r ai.Result, u ai.Usage) error {
	resultJSON, err := json.Marshal(r)
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, d.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `
			INSERT INTO corrections (submission_id, result, provider, model, input_tokens, output_tokens)
			VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (submission_id) DO UPDATE
			   SET result = EXCLUDED.result, provider = EXCLUDED.provider, model = EXCLUDED.model,
			       input_tokens = EXCLUDED.input_tokens, output_tokens = EXCLUDED.output_tokens`,
			id, resultJSON, provider, u.Model, u.InputTokens, u.OutputTokens); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE submissions SET status = 'done', error = NULL, updated_at = now() WHERE id = $1`, id)
		return err
	})
}

func (d *DB) MarkFailed(ctx context.Context, id, reason string) error {
	_, err := d.pool.Exec(ctx, `UPDATE submissions SET status = 'failed', error = $2, updated_at = now() WHERE id = $1`, id, reason)
	return err
}

// maxClaims giới hạn số lần chữa lại một bài làm worker chết, để không gọi AI (tốn tiền) mãi.
const maxClaims = 3

// RecoverStuck trả bài bị kẹt về pending: đang xử lý lâu hơn mức một job được phép chạy (worker đã chết),
// hoặc chờ quá 10 phút (job mất khỏi queue). Bài kẹt quá nhiều lần thì chuyển sang failed.
func (d *DB) RecoverStuck(ctx context.Context, processingLimit time.Duration) (requeue, failed []string, err error) {
	rows, err := d.pool.Query(ctx, `
		UPDATE submissions
		   SET status = CASE WHEN status = 'processing' AND attempts >= $2 THEN 'failed' ELSE 'pending' END,
		       error  = CASE WHEN status = 'processing' AND attempts >= $2 THEN 'worker stopped while processing' END,
		       updated_at = now()
		 WHERE (status = 'processing' AND updated_at < now() - make_interval(secs => $1))
		    OR (status = 'pending' AND updated_at < now() - interval '10 minutes')
		RETURNING id, status`, processingLimit.Seconds(), maxClaims)
	if err != nil {
		return nil, nil, err
	}
	var id, status string
	_, err = pgx.ForEachRow(rows, []any{&id, &status}, func() error {
		if status == "failed" {
			failed = append(failed, id)
		} else {
			requeue = append(requeue, id)
		}
		return nil
	})
	return requeue, failed, err
}

// PushKeys trả về cặp khoá VAPID, tạo bằng generate nếu chưa có. Nhiều worker cùng tạo thì chỉ một cặp được giữ.
func (d *DB) PushKeys(ctx context.Context, generate func() (private, public string, err error)) (private, public string, err error) {
	const query = `SELECT private_key, public_key FROM push_keys`
	err = d.pool.QueryRow(ctx, query).Scan(&private, &public)
	if !errors.Is(err, pgx.ErrNoRows) {
		return private, public, err
	}
	if private, public, err = generate(); err != nil {
		return "", "", err
	}
	if _, err = d.pool.Exec(ctx, `
		INSERT INTO push_keys (private_key, public_key) VALUES ($1, $2) ON CONFLICT DO NOTHING`, private, public); err != nil {
		return "", "", err
	}
	err = d.pool.QueryRow(ctx, query).Scan(&private, &public)
	return private, public, err
}

type PushSubscription struct{ Endpoint, P256dh, Auth string }

func (d *DB) PushSubscriptions(ctx context.Context) ([]PushSubscription, error) {
	rows, err := d.pool.Query(ctx, `SELECT endpoint, p256dh, auth FROM push_subscriptions`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[PushSubscription])
}

func (d *DB) DeletePushSubscription(ctx context.Context, endpoint string) error {
	_, err := d.pool.Exec(ctx, `DELETE FROM push_subscriptions WHERE endpoint = $1`, endpoint)
	return err
}

// maxTurns giới hạn số lượt cũ gửi lại cho AI, để chi phí không tăng mãi theo độ dài hội thoại.
const maxTurns = 10

// ClaimMessage nhận một câu hỏi đang chờ và nạp ngữ cảnh: kết quả chữa bài cùng các lượt trước.
// Các lượt bị từ chối không được gửi lại cho AI.
func (d *DB) ClaimMessage(ctx context.Context, id string) (ai.Conversation, bool, error) {
	var c ai.Conversation
	var submissionID string
	err := d.pool.QueryRow(ctx, `
		UPDATE messages m
		   SET status = 'processing', updated_at = now()
		  FROM corrections c
		 WHERE m.id = $1 AND m.status = 'pending' AND c.submission_id = m.submission_id
		RETURNING m.submission_id, m.question, c.result - 'note_reply' - 'note_on_topic'`, id,
	).Scan(&submissionID, &c.Question, &c.Correction)
	if errors.Is(err, pgx.ErrNoRows) {
		return c, false, nil
	}
	if err != nil {
		return c, false, err
	}

	rows, err := d.pool.Query(ctx, `
		SELECT question, answer FROM (
			SELECT question, answer, created_at FROM messages
			 WHERE submission_id = $1 AND status = 'done' AND on_topic
			 ORDER BY created_at DESC LIMIT $2) recent
		 ORDER BY created_at`, submissionID, maxTurns)
	if err != nil {
		return c, true, err
	}
	c.Turns, err = pgx.CollectRows(rows, pgx.RowToStructByPos[ai.Turn])
	return c, true, err
}

func (d *DB) SaveAnswer(ctx context.Context, id string, a ai.Answer, u ai.Usage) error {
	_, err := d.pool.Exec(ctx, `
		UPDATE messages
		   SET status = 'done', answer = $2, on_topic = $3, error = NULL, model = $4,
		       input_tokens = $5, output_tokens = $6, updated_at = now()
		 WHERE id = $1`, id, a.Reply, a.OnTopic, u.Model, u.InputTokens, u.OutputTokens)
	return err
}

func (d *DB) MarkMessageFailed(ctx context.Context, id, reason string) error {
	_, err := d.pool.Exec(ctx, `UPDATE messages SET status = 'failed', error = $2, updated_at = now() WHERE id = $1`, id, reason)
	return err
}

// Objects đọc ảnh từ S3-compatible storage (SeaweedFS khi chạy local, S3/R2 khi lên cloud).
type Objects struct {
	client *minio.Client
	bucket string
}

func NewObjects(endpoint, region, bucket, accessKey, secretKey string, useSSL bool) (*Objects, error) {
	c, err := minio.New(endpoint, &minio.Options{
		Creds:  credentials.NewStaticV4(accessKey, secretKey, ""),
		Secure: useSSL,
		Region: region,
	})
	if err != nil {
		return nil, err
	}
	return &Objects{client: c, bucket: bucket}, nil
}

func (o *Objects) Get(ctx context.Context, key string) ([]byte, error) {
	obj, err := o.client.GetObject(ctx, o.bucket, key, minio.GetObjectOptions{})
	if err != nil {
		return nil, err
	}
	defer obj.Close()
	return io.ReadAll(obj)
}
