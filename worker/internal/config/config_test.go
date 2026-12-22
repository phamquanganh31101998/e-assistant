package config

import (
	"strings"
	"testing"
)

func setRequired(t *testing.T) {
	t.Helper()
	for k, v := range map[string]string{
		"DATABASE_URL": "postgres://x", "REDIS_URL": "redis://x", "S3_ENDPOINT_HOST": "x:1", "S3_BUCKET": "b",
		"AI_PROVIDER": "", "OPENAI_API_KEY": "", "WORKER_CONCURRENCY": "", "JOB_TIMEOUT": "",
	} {
		t.Setenv(k, v)
	}
}

func TestLoadDefaults(t *testing.T) {
	setRequired(t)
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.AIProvider != "mock" || c.Concurrency != 2 || c.JobTimeout.Seconds() != 90 {
		t.Errorf("giá trị mặc định sai: %+v", c)
	}
}

func TestLoadErrors(t *testing.T) {
	for name, tc := range map[string]struct{ key, value, want string }{
		"thiếu database":     {"DATABASE_URL", "", "DATABASE_URL"},
		"thiếu redis":        {"REDIS_URL", "", "REDIS_URL"},
		"thiếu bucket":       {"S3_BUCKET", "", "S3_BUCKET"},
		"openai thiếu key":   {"AI_PROVIDER", "openai", "OPENAI_API_KEY"},
		"concurrency sai":    {"WORKER_CONCURRENCY", "hai", "WORKER_CONCURRENCY"},
		"timeout sai đơn vị": {"JOB_TIMEOUT", "90", "JOB_TIMEOUT"},
	} {
		t.Run(name, func(t *testing.T) {
			setRequired(t)
			t.Setenv(tc.key, tc.value)
			if _, err := Load(); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("lỗi = %v, mong đợi có %q", err, tc.want)
			}
		})
	}
}
