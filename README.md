# e-assistant

Pet project để **học DevOps**: app iOS chụp ảnh bài viết tiếng Anh → backend gọi AI chữa bài → trả về lỗi sai, cách sửa, giải thích và bài học rút ra.

Quản lý công việc trên Trello (roadmap, task, bug, kiến thức cần học theo từng phase).

## Kiến trúc

```
iOS app ──► API (Node/TS, Fastify) ──► Object storage (S3 API) : lưu ảnh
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
| `db/migrations/` | SQL migrations (golang-migrate) |
| `scripts/` | Script tiện ích, test end-to-end |
| `samples/` | Ảnh mẫu để test |
| `docs/` | Tài liệu kiến trúc và ghi chú |
| `infra/` | (Phase 3+) Terraform, Helm, cấu hình deploy |
| `ios/` | (Phase 7) App SwiftUI |

## Chạy local

Yêu cầu: Docker Desktop (hoặc OrbStack), `make`. Không cần cài Go hay Postgres trên máy, mọi thứ chạy trong container.

```bash
make up      # tạo .env (nếu chưa có), build image và chạy toàn bộ stack
make e2e     # upload samples/weekend.png và in kết quả chữa bài
```

Các lệnh khác: `make help`.

### Dùng AI thật

Mặc định `AI_PROVIDER=mock` trả về kết quả giả để không tốn tiền. Muốn gọi OpenAI thật:

1. Sửa `.env`: `AI_PROVIDER=openai` và điền `OPENAI_API_KEY=...`
2. Nên **đặt giới hạn chi tiêu (usage limit)** trên tài khoản OpenAI trước.
3. `make restart` rồi `make e2e` (hoặc `make e2e img=đường/dẫn/ảnh.jpg`).

Model chỉnh qua `OPENAI_MODEL`. Nên dùng model loại "mini" khi dev cho rẻ.

## API

| Method | Path | Mô tả |
|---|---|---|
| `POST` | `/submissions` | `multipart/form-data`, field `image` (jpeg/png/webp/heic, tối đa 10MB) → `202 {id, status}` |
| `GET` | `/submissions/:id` | Trạng thái (`pending`/`processing`/`done`/`failed`) và kết quả |
| `GET` | `/healthz` | Liveness |
| `GET` | `/readyz` | Readiness (kiểm tra Postgres, Redis, storage) |

```bash
curl -F "image=@samples/weekend.png;type=image/png" http://localhost:3000/submissions
curl http://localhost:3000/submissions/<id>
```

## Ghi chú

- **Object storage local dùng SeaweedFS** (tương thích S3) vì MinIO đã ngừng phát hành Docker image bản community. Code dùng S3 API chuẩn nên lên cloud chỉ cần đổi endpoint (S3, Cloudflare R2...).
- Storage local đang chạy **không xác thực**, chỉ phù hợp cho máy dev.
- Image worker (Go, distroless) chỉ khoảng 17MB, image API (Node alpine) khoảng 180MB. Xem bằng `make sizes`.
