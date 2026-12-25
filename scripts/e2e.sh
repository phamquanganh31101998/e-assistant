#!/usr/bin/env bash
# Test end-to-end: đăng nhập → upload ảnh → chờ worker xử lý → in kết quả.
# Dùng: ./scripts/e2e.sh [đường_dẫn_ảnh]   (mặc định: samples/weekend.png)
# E2E_FULL=1: thử thêm lịch sử, luyện tập và xoá bài. Chỉ dùng với AI mock, vì cần bài chắc chắn có lỗi.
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

# request METHOD ĐƯỜNG_DẪN MÃ_MONG_ĐỢI [JSON]: gọi API, báo lỗi nếu sai mã, in nội dung trả về.
request() {
  local body code
  body=$(curl -s -b "$COOKIES" -X "$1" -w '\n%{http_code}' ${4:+-H 'Content-Type: application/json' -d "$4"} "$API_URL$2")
  code=${body##*$'\n'}
  [ "$code" = "$3" ] || { echo "  $1 $2: mong đợi $3, nhận được $code: $body" >&2; exit 1; }
  echo "${body%$'\n'*}"
}

# contains NỘI_DUNG CHUỖI yes|no
contains() {
  local found=no
  case "$1" in *"$2"*) found=yes ;; esac
  [ "$found" = "$3" ] || { echo "  '$2' trong kết quả: mong đợi $3, nhận được $found: $1" >&2; exit 1; }
}

full() {
  local item="\"submissionId\":\"$ID\",\"mistakeIndex\":"
  echo "→ Lịch sử có bài vừa gửi, trang sau thì không"
  contains "$(request GET /submissions 200)" "$ID" yes
  contains "$(request GET "/submissions?before=$ID" 200)" "$ID" no

  echo "→ Luyện tập: câu làm đúng và câu làm sai đều tạm rời danh sách"
  contains "$(request GET /practice 200)" "${item}0" yes
  request POST "/practice/$ID/0" 200 '{"correct":true}'
  request POST "/practice/$ID/1" 200 '{"correct":false}'
  request POST "/practice/$ID/99" 404 '{"correct":true}' >/dev/null
  contains "$(request GET /practice 200)" "$item" no

  echo "→ Luyện tập: bỏ hẳn câu không phải bài tập"
  request DELETE "/practice/$ID/0" 200 >/dev/null
  request DELETE "/practice/$ID/99" 404 >/dev/null
  contains "$(request GET /practice/skipped 200)" "${item}0" yes
  contains "$(request GET /stats 200)" '"type":"grammar"' yes

  echo "→ Luyện tập: hoàn tác thì câu trở lại, lọc theo loại lỗi"
  request POST "/practice/$ID/0/restore" 200 >/dev/null
  request POST "/practice/$ID/0/restore" 404 >/dev/null
  contains "$(request GET /practice/skipped 200)" "$item" no
  contains "$(request GET "/practice?type=grammar" 200)" "${item}0" yes
  contains "$(request GET "/practice?type=spelling" 200)" "$item" no

  echo "→ Khoá thông báo đẩy đã được tạo"
  contains "$(request GET /push/key 200)" '"key":"B' yes

  echo "→ Xoá bài: mất cả kết quả lẫn ảnh"
  request GET "/submissions/$ID/image" 200 >/dev/null 2>&1
  request DELETE "/submissions/$ID" 200 >/dev/null
  request GET "/submissions/$ID" 404 >/dev/null
  request GET "/submissions/$ID/image" 404 >/dev/null
}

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
      [ "${E2E_FULL:-}" != 1 ] || full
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
