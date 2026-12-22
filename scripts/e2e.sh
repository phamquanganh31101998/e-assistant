#!/usr/bin/env bash
# Test end-to-end: đăng nhập → upload ảnh → chờ worker xử lý → in kết quả.
# Dùng: ./scripts/e2e.sh [đường_dẫn_ảnh]   (mặc định: samples/weekend.png)
set -euo pipefail

API_URL="${API_URL:-http://localhost:3000}"
IMAGE="${1:-samples/weekend.png}"
TIMEOUT="${E2E_TIMEOUT:-120}"
PASSWORD="${APP_PASSWORD:-$(sed -n 's/^APP_PASSWORD=//p' .env 2>/dev/null | tail -1)}"
COOKIES="$(mktemp)"
trap 'rm -f "$COOKIES"' EXIT

case "$(echo "$IMAGE" | tr '[:upper:]' '[:lower:]')" in  # tương thích bash 3.2 của macOS
  *.png) TYPE=image/png ;;
  *.jpg|*.jpeg) TYPE=image/jpeg ;;
  *.webp) TYPE=image/webp ;;
  *.heic) TYPE=image/heic ;;
  *) echo "Không nhận ra định dạng ảnh: $IMAGE" >&2; exit 1 ;;
esac

echo "→ Kiểm tra API sẵn sàng ($API_URL/readyz)"
curl -fsS "$API_URL/readyz" >/dev/null

echo "→ Chưa đăng nhập thì bị từ chối"
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$API_URL/submissions")
[ "$CODE" = 401 ] || { echo "  mong đợi 401, nhận được $CODE" >&2; exit 1; }

echo "→ Đăng nhập"
printf '{"password":"%s"}' "$PASSWORD" |
  curl -fsS -c "$COOKIES" -H 'Content-Type: application/json' -d @- "$API_URL/login" >/dev/null

echo "→ Upload $IMAGE"
RESPONSE=$(curl -fsS -b "$COOKIES" -F "image=@${IMAGE};type=${TYPE}" "$API_URL/submissions")
ID=$(echo "$RESPONSE" | sed -E 's/.*"id":"([^"]+)".*/\1/')
echo "  submission id: $ID"

echo -n "→ Chờ xử lý"
for ((i = 0; i < TIMEOUT; i += 2)); do
  RESULT=$(curl -fsS -b "$COOKIES" "$API_URL/submissions/$ID")
  STATUS=$(echo "$RESULT" | sed -E 's/.*"status":"([a-z]+)".*/\1/')
  case "$STATUS" in
    done)
      echo " ✓"
      if command -v jq >/dev/null; then echo "$RESULT" | jq .; else echo "$RESULT"; fi
      exit 0 ;;
    failed)
      echo " ✗"
      echo "$RESULT" >&2
      exit 1 ;;
  esac
  echo -n "."
  sleep 2
done

echo " ✗ timeout sau ${TIMEOUT}s (status: $STATUS)" >&2
exit 1
