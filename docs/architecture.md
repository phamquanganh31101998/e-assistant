# Kiến trúc & quyết định thiết kế

## Luồng xử lý một bài

1. App gửi `POST /submissions` kèm ảnh.
2. API kiểm tra định dạng và kích thước, lưu ảnh vào bucket `submissions/<id>.<ext>`, tạo bản ghi `status = pending`, `LPUSH` job `{submissionId}` vào Redis list `corrections`, rồi trả `202`.
3. Worker `BRPOP` lấy job, rồi **claim** bằng `UPDATE ... WHERE status = 'pending'`. Chỉ một worker nhận được, nên job bị đẩy trùng cũng không xử lý hai lần (idempotency).
4. Worker tải ảnh, gọi AI. Lỗi tạm thời (429, 5xx, lỗi mạng) được retry với exponential backoff và jitter, tối đa `AI_MAX_ATTEMPTS` lần.
5. Lưu `corrections` và chuyển sang `done` trong cùng một transaction, hoặc chuyển sang `failed` kèm thông báo lỗi.

## Vì sao tách API và Worker?

Gọi LLM mất 5–30 giây. Nếu xử lý ngay trong request HTTP thì request dễ timeout, và lượng request API phục vụ được sẽ bị giới hạn bởi tốc độ của LLM. Khi tách qua queue:
- API luôn phản hồi nhanh.
- Có thể scale worker độc lập (Phase 4: autoscale theo độ dài queue bằng KEDA).
- Retry, timeout và giới hạn chi phí được xử lý tập trung ở một chỗ.

## Kết quả AI (structured output)

Model bị buộc trả JSON đúng schema ([worker/internal/ai/ai.go](../worker/internal/ai/ai.go)):

```json
{
  "original_text": "...",
  "mistakes": [{ "original": "...", "corrected": "...", "type": "grammar|vocabulary|spelling|punctuation|word_order|style", "explanation": "..." }],
  "overall_feedback": "...",
  "lessons": [{ "title": "...", "rule": "...", "examples": ["..."] }]
}
```

Phần giải thích viết bằng ngôn ngữ đặt trong `EXPLANATION_LANGUAGE` (mặc định tiếng Việt).

## Graceful shutdown

- **API:** khi nhận SIGTERM thì `app.close()` (không nhận request mới, chờ request đang chạy) rồi đóng kết nối DB và Redis.
- **Worker:** khi nhận SIGTERM thì ngừng lấy job mới. Job đang chạy dùng context riêng để chạy xong (trong giới hạn `JOB_TIMEOUT`). Compose đặt `stop_grace_period: 100s` để Docker không kill worker giữa chừng.

## Hạn chế đã biết (sẽ cải tiến ở các phase sau)

| Hạn chế | Hướng cải tiến |
|---|---|
| `BRPOP` xoá job ngay khi lấy, nên worker crash giữa chừng sẽ làm job kẹt ở trạng thái `processing` | Reliable queue (`BLMOVE` sang list processing kèm reaper), hoặc SQS có visibility timeout |
| Chưa có xác thực người dùng | Thêm auth (Sign in with Apple / JWT) |
| Chưa có metrics và tracing | Phase 5: Prometheus, OpenTelemetry |
| Storage local không xác thực | Bật S3 identity trên SeaweedFS, hoặc dùng R2/S3 khi deploy |
| Chưa có test và CI | Phase 2: GitHub Actions |
