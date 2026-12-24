package push

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/phamquanganh31101998/e-assistant/worker/internal/store"
)

type fakeStore struct {
	subs    []store.PushSubscription
	deleted []string
}

func (f *fakeStore) PushKeys(_ context.Context, generate func() (string, string, error)) (string, string, error) {
	return generate()
}

func (f *fakeStore) PushSubscriptions(context.Context) ([]store.PushSubscription, error) {
	return f.subs, nil
}

func (f *fakeStore) DeletePushSubscription(_ context.Context, endpoint string) error {
	f.deleted = append(f.deleted, endpoint)
	return nil
}

func TestNotify(t *testing.T) {
	var delivered int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "vapid t=") {
			t.Errorf("thiếu chữ ký VAPID: %q", r.Header.Get("Authorization"))
		}
		if body, _ := io.ReadAll(r.Body); strings.Contains(string(body), "Bài có") {
			t.Error("nội dung thông báo phải được mã hoá")
		}
		switch r.URL.Path {
		case "/gone":
			w.WriteHeader(http.StatusGone)
		case "/broken":
			w.WriteHeader(http.StatusInternalServerError)
		default:
			delivered++
			w.WriteHeader(http.StatusCreated)
		}
	}))
	defer srv.Close()

	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	p256dh := base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes())
	auth := base64.RawURLEncoding.EncodeToString(make([]byte, 16))
	db := &fakeStore{}
	for _, path := range []string{"/gone", "/broken", "/ok"} {
		db.subs = append(db.subs, store.PushSubscription{Endpoint: srv.URL + path, P256dh: p256dh, Auth: auth})
	}

	n, err := New(context.Background(), db, "https://example.com", slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	n.Notify(context.Background(), "id", "Đã chữa xong", "Bài có 2 lỗi.")

	if delivered != 1 {
		t.Errorf("thiết bị còn dùng nhận %d thông báo, mong đợi 1", delivered)
	}
	if len(db.deleted) != 1 || db.deleted[0] != srv.URL+"/gone" {
		t.Errorf("chỉ được xoá thiết bị đã gỡ, đã xoá: %v", db.deleted)
	}
}
