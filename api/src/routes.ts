import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { ALLOWED_CONTENT_TYPES } from "./config.js";
import { db, enqueue, putImage, redis, s3 } from "./clients.js";
import { ListBucketsCommand } from "@aws-sdk/client-s3";

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
};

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

    const body = await file.toBuffer(); // ném lỗi 413 nếu vượt quá giới hạn
    const id = randomUUID();
    const key = `submissions/${id}.${EXTENSIONS[file.mimetype]}`;

    await putImage(key, body, file.mimetype);
    await db.query("INSERT INTO submissions (id, image_key, content_type) VALUES ($1, $2, $3)", [
      id,
      key,
      file.mimetype,
    ]);
    await enqueue(id);

    req.log.info({ submissionId: id, bytes: body.length }, "submission created");
    return reply.code(202).header("Location", `/submissions/${id}`).send({ id, status: "pending" });
  });

  app.get<{ Params: { id: string } }>("/submissions/:id", async (req, reply) => {
    const { id } = req.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply.code(400).send({ error: "Invalid id" });

    const { rows } = await db.query(
      `SELECT s.id, s.status, s.error, s.attempts, s.created_at, s.updated_at,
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
      attempts: r.attempts,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      result: r.result,
      usage: r.model
        ? { provider: r.provider, model: r.model, inputTokens: r.input_tokens, outputTokens: r.output_tokens }
        : null,
    };
  });
}
