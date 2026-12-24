package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/phamquanganh31101998/e-assistant/worker/internal/ai"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/config"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/job"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/push"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/queue"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/store"
	"github.com/phamquanganh31101998/e-assistant/worker/internal/telemetry"
)

func main() {
	healthcheck := flag.Bool("healthcheck", false, "gọi /healthz của chính process rồi thoát (dùng cho Docker HEALTHCHECK)")
	flag.Parse()
	if *healthcheck {
		os.Exit(runHealthcheck())
	}

	if err := run(); err != nil {
		slog.Error("worker exited with error", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	log := newLogger(cfg.LogLevel)

	// ctx bị huỷ khi nhận SIGTERM/SIGINT (docker stop, Ctrl+C, Kubernetes xoá pod).
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	// Nơi nhận trace không chạy (chưa bật giám sát) là chuyện bình thường, nên chỉ ghi ở mức debug.
	stopTracing, err := telemetry.StartTracing(ctx, func(err error) { log.Debug("tracing", "error", err) })
	if err != nil {
		return fmt.Errorf("tracing: %w", err)
	}

	db, err := store.NewDB(ctx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("connect postgres: %w", err)
	}
	defer db.Close()

	q, err := queue.New(ctx, cfg.RedisURL, cfg.QueueName)
	if err != nil {
		return fmt.Errorf("connect redis: %w", err)
	}
	defer q.Close()

	objects, err := store.NewObjects(cfg.S3Endpoint, cfg.S3Region, cfg.S3Bucket, cfg.S3AccessKey, cfg.S3SecretKey, cfg.S3UseSSL)
	if err != nil {
		return fmt.Errorf("object storage: %w", err)
	}

	var corrector ai.Corrector
	switch cfg.AIProvider {
	case "openai":
		corrector = ai.NewOpenAI(cfg.OpenAIAPIKey, cfg.OpenAIModel, cfg.OpenAIBaseURL, cfg.ExplanationLanguage)
	case "mock":
		corrector = ai.Mock{Delay: 2 * time.Second}
	default:
		return fmt.Errorf("unknown AI_PROVIDER %q", cfg.AIProvider)
	}

	notifier, err := push.New(ctx, db, cfg.PushSubject, log)
	if err != nil {
		return fmt.Errorf("push keys: %w", err)
	}

	proc := &job.Processor{DB: db, Objects: objects, AI: telemetry.Observe(corrector, log), Notifier: notifier, MaxAttempts: cfg.MaxAttempts, Log: log}

	health := startHealthServer(cfg.HealthAddr, log)
	log.Info("worker started", "concurrency", cfg.Concurrency, "provider", corrector.Name(), "queue", cfg.QueueName)

	var wg sync.WaitGroup
	for i := range cfg.Concurrency {
		wg.Add(1)
		go func() {
			defer wg.Done()
			loop(ctx, i, q, proc, cfg.JobTimeout, log)
		}()
	}

	wg.Add(1)
	go func() {
		defer wg.Done()
		recoverLoop(ctx, q, proc, cfg.JobTimeout+time.Minute, log)
	}()

	<-ctx.Done()
	log.Info("shutdown signal received, waiting for in-flight jobs")
	wg.Wait()

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = health.Shutdown(shutdownCtx)
	_ = stopTracing(shutdownCtx)
	log.Info("worker stopped cleanly")
	return nil
}

// loop lấy job liên tục cho tới khi ctx bị huỷ. Job đang chạy dùng context riêng
// để được xử lý xong (trong giới hạn JobTimeout) thay vì bị cắt ngang khi shutdown.
func loop(ctx context.Context, id int, q *queue.Queue, proc *job.Processor, timeout time.Duration, log *slog.Logger) {
	log = log.With("worker_id", id)
	for ctx.Err() == nil {
		j, err := q.Pop(ctx, 5*time.Second)
		if errors.Is(err, queue.ErrEmpty) {
			continue
		}
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			log.Error("pop job failed", "error", err)
			time.Sleep(time.Second)
			continue
		}

		jobCtx, cancel := context.WithTimeout(context.Background(), timeout)
		if err := proc.Handle(jobCtx, j); err != nil {
			log.Error("job error", "submission_id", j.SubmissionID, "error", err)
		}
		cancel()
	}
}

// recoverLoop tìm bài bị kẹt ngay khi khởi động, rồi mỗi phút một lần.
func recoverLoop(ctx context.Context, q *queue.Queue, proc *job.Processor, limit time.Duration, log *slog.Logger) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		if err := proc.Recover(ctx, q, limit); err != nil && ctx.Err() == nil {
			log.Error("recover failed", "error", err)
		}
		select {
		case <-ticker.C:
		case <-ctx.Done():
			return
		}
	}
}

func startHealthServer(addr string, log *slog.Logger) *http.Server {
	mux := http.NewServeMux()
	mux.Handle("GET /metrics", telemetry.MetricsHandler())
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	})
	srv := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Error("health server failed", "error", err)
		}
	}()
	return srv
}

func runHealthcheck() int {
	addr := os.Getenv("HEALTH_ADDR")
	if addr == "" {
		addr = ":8081"
	}
	client := http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://127.0.0.1" + addr + "/healthz")
	if err != nil {
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

func newLogger(level string) *slog.Logger {
	var l slog.Level
	if err := l.UnmarshalText([]byte(level)); err != nil {
		l = slog.LevelInfo
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: l}))
	slog.SetDefault(logger)
	return logger
}
