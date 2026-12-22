import assert from "node:assert/strict";
import { after, afterEach, beforeEach, mock, test } from "node:test";

// Cấu hình được đọc lúc import, nên phải đặt biến môi trường trước rồi mới import động.
Object.assign(process.env, {
  LOG_LEVEL: "silent",
  APP_PASSWORD: "test-password",
  DATABASE_URL: "postgres://test:test@127.0.0.1:1/test",
  REDIS_URL: "redis://127.0.0.1:1",
  S3_ENDPOINT: "http://127.0.0.1:1",
  S3_BUCKET: "test",
  MAX_UPLOAD_BYTES: "1024",
});
const { db, redis, s3 } = await import("./clients.js");
redis.on("error", () => {}); // không có Redis thật, bỏ qua lỗi kết nối
redis.disconnect();
const { buildApp } = await import("./app.js");
const { createSession } = await import("./auth.js");
const headers = { cookie: `session=${createSession()}` };
const app = await buildApp();

const ID = "3f2b8c1e-0000-4000-8000-000000000001";

// Mỗi test thay dòng dữ liệu mà database trả về; mặc định là không có gì.
let rows: (sql: string) => unknown[] = () => [];
const calls = { query: [] as { sql: string; params: unknown[] }[], queue: [] as string[], s3: 0 };

beforeEach(() => {
  rows = () => [];
  calls.query = [];
  calls.queue = [];
  calls.s3 = 0;
  mock.method(db, "query", async (sql: string, params: unknown[] = []) => {
    calls.query.push({ sql, params });
    return { rows: rows(sql) };
  });
  mock.method(redis, "lpush", async (_queue: string, job: string) => calls.queue.push(job));
  mock.method(s3, "send", async () => {
    calls.s3++;
    return {};
  });
});
afterEach(() => mock.restoreAll());
after(() => app.close());

function upload(type: string, { note, size = 10 }: { note?: string; size?: number } = {}) {
  const form = new FormData();
  if (note !== undefined) form.append("note", note);
  form.append("image", new Blob([new Uint8Array(size)], { type }), "bai.png");
  return app.inject({ method: "POST", url: "/submissions", headers, payload: form });
}

const ask = (question: unknown, id = ID) =>
  app.inject({ method: "POST", url: `/submissions/${id}/messages`, headers, payload: { question } });

test("upload đúng: 202, lưu ảnh, tạo bản ghi và đẩy job", async () => {
  const res = await upload("image/png", { note: "  giải thích giới từ " });
  assert.equal(res.statusCode, 202);
  const { id, status } = res.json();
  assert.equal(status, "pending");
  assert.equal(res.headers.location, `/submissions/${id}`);
  assert.equal(calls.s3, 1);
  assert.deepEqual(calls.query[0].params, [id, `submissions/${id}.png`, "image/png", "giải thích giới từ"]);
  assert.equal(JSON.parse(calls.queue[0]).submissionId, id);
});

test("upload sai: từ chối mà không lưu gì", async () => {
  assert.equal((await upload("application/pdf")).statusCode, 415);
  assert.equal((await upload("image/png", { size: 2000 })).statusCode, 413);
  assert.equal((await upload("image/png", { note: "a".repeat(1001) })).statusCode, 400);
  assert.deepEqual([calls.s3, calls.query.length, calls.queue.length], [0, 0, 0]);
});

test("xem bài: 400 khi id sai định dạng, 404 khi không có", async () => {
  for (const path of ["", "/image"]) {
    assert.equal((await app.inject({ url: `/submissions/abc${path}`, headers })).statusCode, 400);
    assert.equal((await app.inject({ url: `/submissions/${ID}${path}`, headers })).statusCode, 404);
  }
});

test("hỏi tiếp: 202 và đẩy job kèm messageId", async () => {
  rows = (sql) => (sql.startsWith("SELECT status") ? [{ status: "done" }] : sql.startsWith("INSERT") ? [{ id: "m1" }] : []);
  const res = await ask("Tại sao?");
  assert.equal(res.statusCode, 202);
  const job = JSON.parse(calls.queue[0]);
  assert.deepEqual([job.submissionId, job.messageId], [ID, "m1"]);
});

test("hỏi tiếp: các trường hợp bị từ chối", async () => {
  for (const question of ["   ", "a".repeat(1001), 5, undefined]) assert.equal((await ask(question)).statusCode, 400);
  assert.equal((await ask("Tại sao?")).statusCode, 404);

  rows = (sql) => (sql.startsWith("SELECT status") ? [{ status: "pending" }] : []);
  assert.equal((await ask("Tại sao?")).statusCode, 409, "bài chưa chữa xong");

  rows = (sql) => (sql.startsWith("SELECT status") ? [{ status: "done" }] : []);
  assert.equal((await ask("Tại sao?")).statusCode, 409, "câu trước chưa trả lời xong");
  assert.equal(calls.queue.length, 0);
});

test("readyz: 503 khi database lỗi, healthz vẫn 200", async () => {
  mock.method(redis, "ping", async () => "PONG");
  assert.equal((await app.inject("/readyz")).statusCode, 200);
  mock.method(db, "query", async () => {
    throw new Error("db down");
  });
  assert.equal((await app.inject("/readyz")).statusCode, 503);
  assert.equal((await app.inject("/healthz")).statusCode, 200);
});
