#!/usr/bin/env bash
# Kiểm tra cấu hình giám sát và chạy unit test cho cảnh báo, không cần dựng stack.
set -euo pipefail
cd "$(dirname "$0")/.."

image() { sed -n "s|^ *image: \($1:.*\)|\1|p" docker-compose.yml; }

docker run --rm -v "$PWD/monitoring:/etc/prometheus:ro" -w /etc/prometheus --entrypoint promtool "$(image prom/prometheus)" check config prometheus.yml
docker run --rm -v "$PWD/monitoring:/etc/prometheus:ro" -w /etc/prometheus --entrypoint promtool "$(image prom/prometheus)" test rules alerts_test.yml
docker run --rm -v "$PWD/monitoring:/m:ro" "$(image grafana/loki)" -config.file=/m/loki.yml -verify-config
docker run --rm -v "$PWD/monitoring:/m:ro" "$(image grafana/tempo)" -config.file=/m/tempo.yml -config.verify=true
docker run --rm -v "$PWD/monitoring:/m:ro" "$(image grafana/alloy)" validate /m/alloy.alloy
