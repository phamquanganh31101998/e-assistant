# Kiến trúc & quyết định thiết kế

## Luồng xử lý một bài

1. Web app thu nhỏ ảnh và đổi sang JPEG ngay trên điện thoại (ảnh HEIC của iPhone cũng thành JPEG), rồi gửi `POST /submissions`. Nginx chuyển `/api/*` sang API nên không cần CORS.
2. API kiểm tra định dạng và kích thước, lưu ảnh vào bucket `submissions/<id>.<ext>`, tạo bản ghi `status = pending`, `LPUSH` job `{submissionId}` vào Redis list `corrections`, rồi trả `202`.
3. Worker `BRPOP` lấy job, rồi **claim** bằng `UPDATE ... WHERE status = 'pending'`. Chỉ một worker nhận được, nên job bị đẩy trùng cũng không xử lý hai lần (idempotency).
4. Worker tải ảnh, gọi AI. Lỗi tạm thời (429, 5xx, lỗi mạng) được retry với exponential backoff và jitter, tối đa `AI_MAX_ATTEMPTS` lần.
5. Lưu `corrections` và chuyển sang `done` trong cùng một transaction, hoặc chuyển sang `failed` kèm thông báo lỗi.

## Hỏi tiếp và giới hạn chủ đề

- Câu hỏi lưu ở bảng `messages`, đi qua cùng queue với job chữa bài (job có thêm `messageId`). Mỗi bài chỉ có một câu đang chờ trả lời, do unique index một phần bảo đảm.
- Worker gửi cho AI kết quả chữa bài và tối đa 10 lượt gần nhất. Không gửi lại ảnh, nên mỗi câu hỏi rẻ hơn nhiều so với một lần chữa.
- Model trả về `on_topic`. Nếu là `false`, code bỏ phần model viết và trả câu từ chối cố định. Việc phân loại vẫn do model quyết định nên có thể sai: `make eval` dùng để đo.
- Yêu cầu gửi kèm ảnh mà lạc đề thì bị từ chối, nhưng ảnh vẫn được chữa.

## Đăng nhập

- Một mật khẩu chung (`APP_PASSWORD`), không có bảng người dùng. API không khởi động nếu mật khẩu trống hoặc ngắn hơn 12 ký tự.
- Đăng nhập đúng thì nhận cookie `HttpOnly`, `SameSite=Lax` gồm thời điểm hết hạn và chữ ký HMAC. Server không lưu phiên. Đổi lại, đăng xuất chỉ xoá cookie trên thiết bị đó; muốn thu hồi mọi phiên thì đổi mật khẩu, vì khoá ký suy ra từ mật khẩu.
- Hook `onRequest` khoá mọi route, trừ danh sách công khai trong [api/src/auth.ts](../api/src/auth.ts). Route mới tự động bị khoá.
- Số lần đăng nhập đếm trong Redis, chung cho mọi IP: quá 10 lần trong 15 phút thì trả `429`. Người khác có thể cố tình làm bạn không đăng nhập mới được trong lúc đó, nhưng thiết bị đã đăng nhập vẫn dùng bình thường.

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
| Local chạy HTTP nên mật khẩu và cookie đi qua Wi-Fi không mã hoá | HTTPS ở Phase 3, kèm `COOKIE_SECURE=true` |
| Chưa có metrics và tracing | Phase 5: Prometheus, OpenTelemetry |
| Storage local không xác thực | Bật S3 identity trên SeaweedFS, hoặc dùng R2/S3 khi deploy |
| Phần truy vấn database chỉ được kiểm tra qua e2e, chưa có integration test riêng | Test với Postgres thật trong CI |
