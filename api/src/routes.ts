import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { ALLOWED_CONTENT_TYPES } from "./config.js";
import { db, deleteImage, enqueue, getImage, putImage, redis, s3 } from "./clients.js";
import { ListBucketsCommand } from "@aws-sdk/client-s3";

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
};

const MAX_TEXT = 1000; // độ dài tối đa của yêu cầu thêm và câu hỏi

const PAGE_SIZE = 50;

export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function routes(app: FastifyInstance): Promise<void> {
  // Liveness: process còn sống là đủ.
  app.get("/healthz", async () => ({ status: "ok" }));

  // Readiness: chỉ nhận traffic khi các dependency đã sẵn sàng.
  app.get("/readyz", async (_req, reply) => {
    try {
      await Promise.all([db.query("SELECT 1"), redis.ping(), s3.send(new ListBucketsCommand({}))]);
      return { status: "ready" };
    } catch (err) {
      app.log.warn({ err }, "readiness check failed");
      return reply.code(503).send({ status: "not_ready" });
    }
  });

  // Upload ảnh bài làm → lưu storage → tạo record → đẩy job vào queue.
  app.post("/submissions", async (req, reply) => {
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: "Field 'image' is required (multipart/form-data)" });
    if (!ALLOWED_CONTENT_TYPES.has(file.mimetype)) {
      return reply.code(415).send({ error: `Unsupported content type: ${file.mimetype}` });
    }

    // Field "note" phải đứng trước "image" trong form thì mới đọc được ở đây.
    const noteField = file.fields.note;
    const note =
      noteField && "value" in noteField && typeof noteField.value === "string" ? noteField.value.trim() : "";
    if (note.length > MAX_TEXT) return reply.code(400).send({ error: `Note is longer than ${MAX_TEXT} characters` });

    const body = await file.toBuffer(); // ném lỗi 413 nếu vượt quá giới hạn
    const id = randomUUID();
    const key = `submissions/${id}.${EXTENSIONS[file.mimetype]}`;

    await putImage(key, body, file.mimetype);
    await db.query("INSERT INTO submissions (id, image_key, content_type, note) VALUES ($1, $2, $3, $4)", [
      id,
      key,
      file.mimetype,
      note || null,
    ]);
    await enqueue({ submissionId: id });

    req.log.info({ submissionId: id, bytes: body.length }, "submission created");
    return reply.code(202).header("Location", `/submissions/${id}`).send({ id, status: "pending" });
  });

  // Lịch sử, mới nhất trước, chỉ trả phần tóm tắt cho nhẹ. `before` là id bài cuối của trang trước.
  app.get<{ Querystring: { before?: string } }>("/submissions", async (req, reply) => {
    const { before } = req.query;
    if (before !== undefined && !UUID.test(before)) return reply.code(400).send({ error: "Invalid id" });
    const { rows } = await db.query(
      `SELECT s.id, s.status, s.created_at,
              left(c.result->>'original_text', 140) AS excerpt,
              jsonb_array_length(c.result->'mistakes') AS mistake_count
         FROM submissions s
         LEFT JOIN corrections c ON c.submission_id = s.id
        WHERE $1::uuid IS NULL
           OR (s.created_at, s.id) < (SELECT created_at, id FROM submissions WHERE id = $1)
        ORDER BY s.created_at DESC, s.id DESC
        LIMIT ${PAGE_SIZE + 1}`, // lấy dư một bài để biết còn trang sau không
      [before ?? null],
    );
    return {
      hasMore: rows.length > PAGE_SIZE,
      items: rows.slice(0, PAGE_SIZE).map((r) => ({
        id: r.id,
        status: r.status,
        createdAt: r.created_at,
        excerpt: r.excerpt,
        mistakeCount: r.mistake_count,
      })),
    };
  });

  app.get<{ Params: { id: string } }>("/submissions/:id/image", async (req, reply) => {
    const { id } = req.params;
    if (!UUID.test(id)) return reply.code(400).send({ error: "Invalid id" });
    const { rows } = await db.query("SELECT image_key, content_type FROM submissions WHERE id = $1", [id]);
    if (rows.length === 0) return reply.code(404).send({ error: "Not found" });
    const image = await getImage(rows[0].image_key);
    return reply
      .type(rows[0].content_type)
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "private, max-age=31536000, immutable")
      .send(image);
  });

  app.get<{ Params: { id: string } }>("/submissions/:id", async (req, reply) => {
    const { id } = req.params;
    if (!UUID.test(id)) return reply.code(400).send({ error: "Invalid id" });

    const { rows } = await db.query(
      `SELECT s.id, s.status, s.error, s.note, s.attempts, s.created_at, s.updated_at,
              c.result, c.provider, c.model, c.input_tokens, c.output_tokens
         FROM submissions s
         LEFT JOIN corrections c ON c.submission_id = s.id
        WHERE s.id = $1`,
      [id],
    );
    if (rows.length === 0) return reply.code(404).send({ error: "Not found" });

    const r = rows[0];
    return {
      id: r.id,
      status: r.status,
      error: r.error,
      note: r.note,
      attempts: r.attempts,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      result: r.result,
      usage: r.model
        ? { provider: r.provider, model: r.model, inputTokens: r.input_tokens, outputTokens: r.output_tokens }
        : null,
    };
  });

  // Xoá ảnh trước: nếu xoá database bị lỗi thì bài vẫn còn đó để bấm xoá lại, không để sót ảnh mồ côi.
  app.delete<{ Params: { id: string } }>("/submissions/:id", async (req, reply) => {
    const { id } = req.params;
    if (!UUID.test(id)) return reply.code(400).send({ error: "Invalid id" });
    const { rows } = await db.query("SELECT image_key FROM submissions WHERE id = $1", [id]);
    if (rows.length === 0) return reply.code(404).send({ error: "Not found" });
    await deleteImage(rows[0].image_key);
    await db.query("DELETE FROM submissions WHERE id = $1", [id]); // kết quả, hội thoại, luyện tập xoá theo (CASCADE)
    req.log.info({ submissionId: id }, "submission deleted");
    return { status: "ok" };
  });

  // Hội thoại hỏi tiếp về một bài. Câu hỏi chờ quá 5 phút (vd worker chết giữa chừng) coi như lỗi,
  // để người dùng hỏi lại được.
  app.get<{ Params: { id: string } }>("/submissions/:id/messages", async (req, reply) => {
    const { id } = req.params;
    if (!UUID.test(id)) return reply.code(400).send({ error: "Invalid id" });
    const { rows } = await db.query(
      `SELECT id, question, answer, on_topic,
              CASE WHEN status IN ('pending', 'processing') AND created_at < now() - interval '5 minutes'
                   THEN 'failed' ELSE status END AS status
         FROM messages
        WHERE submission_id = $1
        ORDER BY created_at`,
      [id],
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        question: r.question,
        answer: r.answer,
        onTopic: r.on_topic,
        status: r.status,
      })),
    };
  });

  app.post<{ Params: { id: string }; Body: { question?: unknown } | undefined }>(
    "/submissions/:id/messages",
    async (req, reply) => {
      const { id } = req.params;
      if (!UUID.test(id)) return reply.code(400).send({ error: "Invalid id" });
      const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
      if (!question || question.length > MAX_TEXT) {
        return reply.code(400).send({ error: `Question must be 1-${MAX_TEXT} characters` });
      }

      const { rows } = await db.query("SELECT status FROM submissions WHERE id = $1", [id]);
      if (rows.length === 0) return reply.code(404).send({ error: "Not found" });
      if (rows[0].status !== "done") return reply.code(409).send({ error: "Submission is not corrected yet" });

      await db.query(
        `UPDATE messages SET status = 'failed', error = 'timed out', updated_at = now()
          WHERE submission_id = $1 AND status IN ('pending', 'processing')
            AND created_at < now() - interval '5 minutes'`,
        [id],
      );
      const inserted = await db.query(
        `INSERT INTO messages (submission_id, question) VALUES ($1, $2)
         ON CONFLICT (submission_id) WHERE status IN ('pending', 'processing') DO NOTHING
         RETURNING id`,
        [id, question],
      );
      if (inserted.rows.length === 0) {
        return reply.code(409).send({ error: "The previous question is still being answered" });
      }
      const messageId: string = inserted.rows[0].id;
      await enqueue({ submissionId: id, messageId });
      return reply.code(202).send({ id: messageId, status: "pending" });
    },
  );
}
