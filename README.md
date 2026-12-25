# e-assistant

Pet project để **học DevOps**: web app dùng trên điện thoại, chụp ảnh bài viết tiếng Anh → backend gọi AI chữa bài → trả về lỗi sai, cách sửa, giải thích và bài học rút ra.

Quản lý công việc trên Trello (roadmap, task, bug, kiến thức cần học theo từng phase).

## Kiến trúc

```
Web app (React, nginx) ──► API (Node/TS, Fastify) ──► Object storage (S3 API) : lưu ảnh
                                 │                └──► PostgreSQL               : submissions, corrections
                                 │ LPUSH job
                                 ▼
                               Redis queue
                                 │ BRPOP
                                 ▼
                            Worker (Go) ──► lấy ảnh ──► AI provider (OpenAI / mock) ──► lưu kết quả vào Postgres
```

- **API** nhận ảnh, lưu vào storage, tạo bản ghi `pending`, đẩy job vào queue rồi trả `202 Accepted` ngay.
- **Worker** lấy job, gọi AI với *structured output* (JSON schema), lưu kết quả và chuyển trạng thái sang `done` hoặc `failed`.
- App hỏi lại `GET /submissions/:id` (polling) cho tới khi có kết quả.

Chi tiết thêm ở [docs/architecture.md](docs/architecture.md).

## Cấu trúc repo

| Thư mục | Nội dung |
|---|---|
| `api/` | REST API (Node 22, TypeScript, Fastify) |
| `worker/` | Worker xử lý job (Go) |
| `web/` | Web app (React, Vite), nginx phục vụ file tĩnh và chuyển `/api` sang API |
| `db/migrations/` | SQL migrations (golang-migrate) |
| `k8s/` | Chạy trên Kubernetes: Helm chart, KEDA, Argo CD. Xem [k8s/README.md](k8s/README.md) |
| `monitoring/` | Giám sát: Prometheus, Grafana, Loki, Tempo. Xem [monitoring/README.md](monitoring/README.md) |
| `scripts/` | Script tiện ích, test end-to-end |
| `samples/` | Ảnh mẫu để test |
| `docs/` | Tài liệu kiến trúc và ghi chú |
| `.github/` | CI (GitHub Actions) và Dependabot |
| `infra/` | (Phase 3+) Terraform, Helm, cấu hình deploy |

## Chạy local

Yêu cầu: Docker Desktop (hoặc OrbStack), `make`. Không cần cài Go hay Postgres trên máy, mọi thứ chạy trong container.

```bash
make up      # tạo .env (nếu chưa có), build image và chạy toàn bộ stack
make e2e     # upload samples/weekend.png và in kết quả chữa bài
```

`make up` tự tạo mật khẩu đăng nhập trong `.env`. Xem bằng `make password`.

Các lệnh khác: `make help`.

### Mở trên điện thoại

Điện thoại và máy tính phải chung Wi-Fi.

```bash
make phone   # in ra địa chỉ, vd http://192.168.1.10:8088
```

Mở địa chỉ đó bằng Safari, bấm nút Chia sẻ, chọn **Thêm vào MH chính**, rồi mở app từ đó và đăng nhập. App ngoài MH chính không dùng chung đăng nhập với Safari. Trên máy tính thì mở <http://localhost:8088>.

### Xem khi mất mạng và thông báo đẩy

Hai tính năng này dùng service worker, và trình duyệt chỉ cho chạy qua **HTTPS** hoặc `localhost`. Mở bằng địa chỉ `make phone` (HTTP) thì chưa có, phải chờ deploy lên server có HTTPS. Trên máy tính thử được ngay ở <http://localhost:8088>.

Trên iPhone, thông báo chỉ có khi mở app từ Màn hình chính (iOS 16.4 trở lên). Khi deploy, nên đặt `PUSH_SUBJECT` trong `.env` là địa chỉ liên hệ thật.

### Sửa giao diện

```bash
cd web && npm install && npm run dev   # tự tải lại khi sửa code, cần `make up` chạy sẵn
npm test                               # test đánh dấu lỗi, luyện tập, thống kê, cắt ảnh
```

### Xem app đang chạy thế nào

```bash
make monitor        # chạy app kèm giám sát, rồi mở http://localhost:3001
make monitor-stop   # tắt phần giám sát, app vẫn chạy
```

Có biểu đồ, log, trace, cảnh báo và ước tính tiền AI. Hướng dẫn ở [monitoring/README.md](monitoring/README.md).

### Dùng AI thật

Mặc định `AI_PROVIDER=mock` trả về kết quả giả để không tốn tiền. Muốn gọi OpenAI thật:

1. Sửa `.env`: `AI_PROVIDER=openai` và điền `OPENAI_API_KEY=...`
2. Nên **đặt giới hạn chi tiêu (usage limit)** trên tài khoản OpenAI trước.
3. `make restart` rồi `make e2e` (hoặc `make e2e img=đường/dẫn/ảnh.jpg`).

AI chỉ nhận yêu cầu liên quan tới tiếng Anh. Sau khi đổi model hoặc sửa prompt, chạy `make eval` để kiểm tra AI thật vẫn từ chối đúng (11 lượt gọi ngắn, tốn một ít tiền).

Model chỉnh qua `OPENAI_MODEL`. Nên dùng model loại "mini" khi dev cho rẻ.

## CI

Mỗi PR chạy [ci.yml](.github/workflows/ci.yml), và chỉ chạy phần có thay đổi:

- **Lint + test** từng service: oxlint, golangci-lint, typecheck, unit test.
- **E2E + quét bảo mật:** build image, chạy cả stack với AI mock, rồi quét bằng Trivy. Lỗ hổng HIGH/CRITICAL đã có bản vá sẽ làm CI đỏ.
- **CI passed:** check tổng hợp, dùng cho branch protection.

Khi merge vào `main`, CI chạy hết rồi push image (amd64 + arm64) lên `ghcr.io/phamquanganh31101998/e-assistant-{api,web,worker}`, tag `sha-<commit>` và `main`.

Chạy `make check` trước khi push để bắt lỗi sớm. CI không dùng API key nào.

## API

Trừ `/login`, `/logout`, `/healthz` và `/readyz`, mọi route đều cần cookie đăng nhập, thiếu thì trả `401`.

| Method | Path | Mô tả |
|---|---|---|
| `POST` | `/login` | JSON `{password}` → cookie `session` dùng 90 ngày. Sai quá 10 lần trong 15 phút thì trả `429` |
| `POST` | `/logout` | Xoá cookie |
| `GET` | `/session` | Kiểm tra đăng nhập và gia hạn cookie |
| `POST` | `/submissions` | `multipart/form-data`, field `note` (không bắt buộc, tối đa 1000 ký tự, đứng trước ảnh) và `image` (jpeg/png/webp/heic, tối đa 10MB) → `202 {id, status}` |
| `GET` | `/submissions?before=<id>` | Lịch sử (tóm tắt), mỗi trang 50 bài, mới nhất trước. `before` là id bài cuối của trang trước |
| `GET` | `/submissions/:id/image` | Ảnh bài làm |
| `GET` | `/submissions/:id` | Trạng thái (`pending`/`processing`/`done`/`failed`) và kết quả |
| `POST` | `/submissions/:id/messages` | Hỏi tiếp về bài đã chữa, JSON `{question}` → `202 {id, status}` |
| `GET` | `/submissions/:id/messages` | Các câu hỏi và câu trả lời của bài |
| `DELETE` | `/submissions/:id` | Xoá hẳn bài: ảnh, kết quả, hội thoại và phần luyện tập |
| `GET` | `/practice` | Tối đa 20 câu tới hạn luyện, kèm `total`, `nextDueAt` và số câu theo loại lỗi (`types`). `?type=grammar` để chỉ lấy một loại |
| `GET` | `/practice/skipped` | Các câu đã bỏ |
| `POST` | `/practice/:id/:index` | Ghi kết quả luyện lỗi thứ `index` của bài, JSON `{correct}` |
| `DELETE` | `/practice/:id/:index` | Câu không phải bài tập: bỏ hẳn, không nhắc lại nữa |
| `POST` | `/practice/:id/:index/restore` | Đưa câu đã bỏ trở lại phần luyện tập |
| `GET` | `/stats` | Số lỗi theo loại; số từ và số lỗi mỗi tháng trong 6 tháng gần nhất |
| `GET` | `/push/key` | Khoá công khai để đăng ký thông báo đẩy |
| `POST`, `DELETE` | `/push/subscriptions` | Bật, tắt thông báo cho một thiết bị |
| `GET` | `/healthz` | Liveness |
| `GET` | `/readyz` | Readiness (kiểm tra Postgres, Redis, storage) |

```bash
curl -c cookies.txt --json "{\"password\":\"$(make -s password)\"}" http://localhost:3000/login
curl -b cookies.txt -F "image=@samples/weekend.png;type=image/png" http://localhost:3000/submissions
curl -b cookies.txt http://localhost:3000/submissions/<id>
```

## Ghi chú

- **Object storage local dùng SeaweedFS** (tương thích S3) vì MinIO đã ngừng phát hành Docker image bản community. Code dùng S3 API chuẩn nên lên cloud chỉ cần đổi endpoint (S3, Cloudflare R2...).
- **Đăng nhập bằng một mật khẩu chung** (`APP_PASSWORD`), vì app chỉ có một người dùng. Đổi mật khẩu trong `.env` rồi `make restart` thì mọi thiết bị phải đăng nhập lại. Khi deploy sau HTTPS phải đặt `COOKIE_SECURE=true`.
- Storage local đang chạy **không xác thực**, chỉ phù hợp cho máy dev.
- Image worker và API đều là distroless (không shell, không npm), nên `docker exec ... sh` không dùng được. Worker khoảng 17MB, API khoảng 180MB, web khoảng 30MB. Xem bằng `make sizes`.
