// Package config đọc cấu hình worker từ biến môi trường (12-factor).
package config

import (
	"fmt"
	"os"
	"strconv"
	"time"
)

type Config struct {
	DatabaseURL string
	RedisURL    string
	QueueName   string

	S3Endpoint  string // host:port, không có scheme
	S3UseSSL    bool
	S3Region    string
	S3Bucket    string
	S3AccessKey string
	S3SecretKey string

	AIProvider          string // "openai" | "mock"
	OpenAIAPIKey        string
	OpenAIModel         string
	OpenAIBaseURL       string
	ExplanationLanguage string

	PushSubject string // địa chỉ liên hệ (https:// hoặc mailto:) gửi kèm cho máy chủ thông báo

	Concurrency int
	JobTimeout  time.Duration
	MaxAttempts int
	HealthAddr  string
	LogLevel    string
}

func Load() (Config, error) {
	c := Config{
		DatabaseURL:         os.Getenv("DATABASE_URL"),
		RedisURL:            os.Getenv("REDIS_URL"),
		QueueName:           getenv("QUEUE_NAME", "corrections"),
		S3Endpoint:          os.Getenv("S3_ENDPOINT_HOST"),
		S3UseSSL:            getenv("S3_USE_SSL", "false") == "true",
		S3Region:            getenv("S3_REGION", "us-east-1"),
		S3Bucket:            os.Getenv("S3_BUCKET"),
		S3AccessKey:         getenv("S3_ACCESS_KEY", "local"),
		S3SecretKey:         getenv("S3_SECRET_KEY", "local"),
		AIProvider:          getenv("AI_PROVIDER", "mock"),
		OpenAIAPIKey:        os.Getenv("OPENAI_API_KEY"),
		OpenAIModel:         getenv("OPENAI_MODEL", "gpt-4o-mini"),
		OpenAIBaseURL:       getenv("OPENAI_BASE_URL", "https://api.openai.com/v1"),
		ExplanationLanguage: getenv("EXPLANATION_LANGUAGE", "Vietnamese"),
		PushSubject:         getenv("PUSH_SUBJECT", "https://example.com"),
		HealthAddr:          getenv("HEALTH_ADDR", ":8081"),
		LogLevel:            getenv("LOG_LEVEL", "info"),
	}

	var err error
	if c.Concurrency, err = strconv.Atoi(getenv("WORKER_CONCURRENCY", "2")); err != nil {
		return c, fmt.Errorf("WORKER_CONCURRENCY: %w", err)
	}
	if c.MaxAttempts, err = strconv.Atoi(getenv("AI_MAX_ATTEMPTS", "3")); err != nil {
		return c, fmt.Errorf("AI_MAX_ATTEMPTS: %w", err)
	}
	if c.JobTimeout, err = time.ParseDuration(getenv("JOB_TIMEOUT", "90s")); err != nil {
		return c, fmt.Errorf("JOB_TIMEOUT: %w", err)
	}

	for name, v := range map[string]string{
		"DATABASE_URL": c.DatabaseURL, "REDIS_URL": c.RedisURL,
		"S3_ENDPOINT_HOST": c.S3Endpoint, "S3_BUCKET": c.S3Bucket,
	} {
		if v == "" {
			return c, fmt.Errorf("missing required env var: %s", name)
		}
	}
	if c.AIProvider == "openai" && c.OpenAIAPIKey == "" {
		return c, fmt.Errorf("AI_PROVIDER=openai requires OPENAI_API_KEY")
	}
	return c, nil
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
