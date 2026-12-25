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

## Luyện tập câu sai

- Mỗi lỗi trong `corrections.result` là một câu luyện, nên bài chữa từ trước cũng có sẵn câu để luyện. Bảng `practice` chỉ lưu tiến độ; chưa có dòng nào nghĩa là chưa luyện.
- AI có thể trích nhầm đoạn không phải lỗi. Người dùng bấm "Đây không phải là bài tập" thì câu đó có `due_at = 'infinity'`: không bao giờ tới hạn nữa, cho tới khi được hoàn tác. Bài gốc trong lịch sử giữ nguyên.
- Thống kê tính thẳng từ `corrections.result`, không có bảng riêng, và không tính các câu đã bỏ. Xu hướng theo tháng dùng số lỗi trên 100 từ, vì viết nhiều hơn thì tự nhiên nhiều lỗi hơn.
- Câu có nhiều lỗi thì web sửa sẵn các lỗi khác, mỗi lần chỉ luyện một lỗi. Web tự so câu trả lời với đáp án, không gọi AI. Một câu có thể có nhiều cách sửa, nên người dùng được tự chấm lại là đúng.
- Đúng liên tiếp thì gặp lại sau 1, 3, 7, 14, 30, rồi 60 ngày. Sai thì gặp lại sau 10 phút và đếm lại từ đầu.

## Job bị kẹt

`BRPOP` xoá job khỏi queue ngay khi lấy, nên worker chết giữa chừng là mất job. Thay vì làm queue phức tạp hơn, worker tìm trong database mỗi phút: bài `processing` lâu hơn `JOB_TIMEOUT` + 1 phút, hoặc `pending` quá 10 phút, thì được đẩy lại. Đẩy trùng không sao, vì bước claim chỉ cho một worker nhận. Một bài làm worker chết 3 lần thì chuyển sang `failed`, để không gọi AI mãi.

## Xem khi mất mạng và thông báo đẩy

- [web/public/sw.js](../web/public/sw.js) lưu giao diện, và lưu các bài đã xem cùng 20 bài gần nhất. Có mạng thì luôn lấy bản mới; mất mạng, server lỗi hoặc chậm quá 4 giây thì dùng bản lưu. Ảnh chỉ lưu khi đã mở bài.
- Đăng xuất hoặc hết phiên thì xoá hết bài đã lưu trên máy.
- Worker gửi thông báo thẳng tới máy chủ của Apple, Google hoặc Mozilla, nội dung được mã hoá và chỉ có số lỗi. Khoá VAPID do worker tạo ở lần chạy đầu và lưu trong bảng `push_keys`.
- API chỉ nhận địa chỉ đăng ký thuộc các máy chủ đó, để không ai lợi dụng worker gọi vào địa chỉ nội bộ.

## Đăng nhập

- Một mật khẩu chung (`APP_PASSWORD`), không có bảng người dùng. API không khởi động nếu mật khẩu trống hoặc ngắn hơn 12 ký tự.
- Đăng nhập đúng thì nhận cookie `HttpOnly`, `SameSite=Lax` gồm thời điểm hết hạn và chữ ký HMAC. Server không lưu phiên. Đổi lại, đăng xuất chỉ xoá cookie trên thiết bị đó; muốn thu hồi mọi phiên thì đổi mật khẩu, vì khoá ký suy ra từ mật khẩu.
- Hook `onRequest` khoá mọi route, trừ danh sách công khai trong [api/src/auth.ts](../api/src/auth.ts). Route mới tự động bị khoá.
- Số lần đăng nhập đếm trong Redis, chung cho mọi IP: quá 10 lần trong 15 phút thì trả `429`. Người khác có thể cố tình làm bạn không đăng nhập mới được trong lúc đó, nhưng thiết bị đã đăng nhập vẫn dùng bình thường.

## Vì sao tách API và Worker?

Gọi LLM mất 5–30 giây. Nếu xử lý ngay trong request HTTP thì request dễ timeout, và lượng request API phục vụ được sẽ bị giới hạn bởi tốc độ của LLM. Khi tách qua queue:
- API luôn phản hồi nhanh.
- Có thể scale worker độc lập (Phase 4: autoscale theo độ dài queue bằng KEDA, xem [k8s/README.md](../k8s/README.md)).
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

## Giám sát

- Metrics: api mở cổng riêng 9464, worker dùng chung cổng health 8081. Nginx không chuyển tới hai cổng này, nên bên ngoài không đọc được.
- Trace: api gửi mã trace (`traceparent`) kèm trong job, worker ghi tiếp vào cùng trace đó. Trace không chứa bài làm, câu hỏi hay câu trả lời.
- Tiền AI là ước tính theo bảng giá trong [cost.go](../worker/internal/telemetry/cost.go). Đổi sang model chưa có trong bảng thì worker ghi cảnh báo vào log và không tính tiền.
- Không đặt `OTEL_EXPORTER_OTLP_ENDPOINT` thì trace tắt hẳn (như trong Kubernetes hiện nay).

## Graceful shutdown

- **API:** khi nhận SIGTERM thì `app.close()` (không nhận request mới, chờ request đang chạy) rồi đóng kết nối DB và Redis.
- **Worker:** khi nhận SIGTERM thì ngừng lấy job mới. Job đang chạy dùng context riêng để chạy xong (trong giới hạn `JOB_TIMEOUT`). Compose đặt `stop_grace_period: 100s` để Docker không kill worker giữa chừng.

## Hạn chế đã biết (sẽ cải tiến ở các phase sau)

| Hạn chế | Hướng cải tiến |
|---|---|
| Câu hỏi thêm bị kẹt khi worker crash thì báo lỗi sau 5 phút, phải tự hỏi lại | Đẩy lại tự động như job chữa bài |
| Local chạy HTTP nên mật khẩu và cookie đi qua Wi-Fi không mã hoá | HTTPS ở Phase 3, kèm `COOKIE_SECURE=true` |
| Cảnh báo chỉ hiện trong Grafana, chưa gửi tới điện thoại | Gửi qua Alertmanager khi có server chạy 24/7 |
| Giám sát mới có ở docker compose, chưa có trong Kubernetes | Thêm khi có cluster chạy thật |
| Storage local không xác thực | Bật S3 identity trên SeaweedFS, hoặc dùng R2/S3 khi deploy |
| Phần truy vấn database chỉ được kiểm tra qua e2e, chưa có integration test riêng | Test với Postgres thật trong CI |
