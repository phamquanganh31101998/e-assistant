// Package push gửi thông báo đẩy (Web Push) tới các thiết bị đã bật thông báo.
package push

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	"github.com/phamquanganh31101998/e-assistant/worker/internal/store"
)

// timeout tính cho cả lượt gửi, để máy chủ thông báo chậm không giữ worker lại lâu.
const timeout = 10 * time.Second

type Store interface {
	PushKeys(ctx context.Context, generate func() (private, public string, err error)) (private, public string, err error)
	PushSubscriptions(ctx context.Context) ([]store.PushSubscription, error)
	DeletePushSubscription(ctx context.Context, endpoint string) error
}

type Notifier struct {
	db      Store
	options webpush.Options
	log     *slog.Logger
}

func New(ctx context.Context, db Store, subject string, log *slog.Logger) (*Notifier, error) {
	private, public, err := db.PushKeys(ctx, webpush.GenerateVAPIDKeys)
	if err != nil {
		return nil, err
	}
	return &Notifier{db: db, log: log, options: webpush.Options{
		HTTPClient:      &http.Client{Timeout: timeout},
		Subscriber:      subject,
		VAPIDPrivateKey: private,
		VAPIDPublicKey:  public,
		TTL:             24 * 60 * 60, // điện thoại tắt máy thì máy chủ giữ thông báo tối đa một ngày
	}}, nil
}

// Notify gửi tới mọi thiết bị. Lỗi chỉ ghi log: bài đã chữa xong, không gửi được thông báo không làm hỏng job.
func (n *Notifier) Notify(ctx context.Context, submissionID, title, body string) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	log := n.log.With("submission_id", submissionID)

	subs, err := n.db.PushSubscriptions(ctx)
	if err != nil {
		log.Error("list push subscriptions failed", "error", err)
		return
	}
	payload, err := json.Marshal(map[string]string{"id": submissionID, "title": title, "body": body})
	if err != nil {
		log.Error("encode push payload failed", "error", err)
		return
	}
	for _, s := range subs {
		n.send(ctx, log, s, payload)
	}
}

func (n *Notifier) send(ctx context.Context, log *slog.Logger, s store.PushSubscription, payload []byte) {
	options := n.options
	res, err := webpush.SendNotificationWithContext(ctx, payload, &webpush.Subscription{
		Endpoint: s.Endpoint,
		Keys:     webpush.Keys{P256dh: s.P256dh, Auth: s.Auth},
	}, &options)
	if err != nil {
		log.Error("push failed", "error", err)
		return
	}
	defer res.Body.Close()

	switch {
	case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusGone:
		// Người dùng đã gỡ app hoặc tắt thông báo trên thiết bị đó.
		log.Info("push subscription is gone, removing")
		if err := n.db.DeletePushSubscription(ctx, s.Endpoint); err != nil {
			log.Error("remove push subscription failed", "error", err)
		}
	case res.StatusCode >= 300:
		reason, _ := io.ReadAll(io.LimitReader(res.Body, 200))
		log.Error("push rejected", "status", res.StatusCode, "reason", string(reason))
	default:
		log.Info("push sent")
	}
}
