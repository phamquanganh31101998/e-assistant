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
const { registry } = await import("./metrics.js");
const { startTracing } = await import("./telemetry.js");
const { InMemorySpanExporter, SimpleSpanProcessor } = await import("@opentelemetry/sdk-trace");
const spans = new InMemorySpanExporter();
startTracing(new SimpleSpanProcessor({ exporter: spans }));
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
  spans.reset();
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

test("lịch sử: báo còn trang sau và từ chối con trỏ sai", async () => {
  rows = () => Array.from({ length: 51 }, () => ({ id: ID, status: "done" }));
  const page = (await app.inject({ url: `/submissions?before=${ID}`, headers })).json();
  assert.deepEqual([page.items.length, page.hasMore], [50, true]);
  assert.deepEqual(calls.query[0].params, [ID]);
  assert.equal((await app.inject({ url: "/submissions?before=abc", headers })).statusCode, 400);
});

test("xoá bài: xoá ảnh rồi mới xoá bản ghi; lỗi storage thì giữ bản ghi", async () => {
  const remove = (id = ID) => app.inject({ method: "DELETE", url: `/submissions/${id}`, headers });
  const deletes = () => calls.query.filter((q) => q.sql.startsWith("DELETE")).length;
  assert.equal((await remove("abc")).statusCode, 400);
  assert.equal((await remove()).statusCode, 404);

  rows = (sql) => (sql.startsWith("SELECT image_key") ? [{ image_key: "k" }] : []);
  assert.equal((await remove()).statusCode, 200);
  assert.deepEqual([calls.s3, deletes()], [1, 1]);

  mock.method(s3, "send", async () => {
    throw new Error("storage down");
  });
  assert.equal((await remove()).statusCode, 500);
  assert.equal(deletes(), 1);
});

test("luyện tập: kiểm tra đầu vào, 404 khi câu không tồn tại", async () => {
  const answer = (path: string, payload: object) => app.inject({ method: "POST", url: `/practice/${path}`, headers, payload });
  assert.equal((await answer("abc/0", { correct: true })).statusCode, 400);
  assert.equal((await answer(`${ID}/-1`, { correct: true })).statusCode, 400);
  assert.equal((await answer(`${ID}/0`, { correct: "yes" })).statusCode, 400);
  assert.equal(calls.query.length, 0);
  assert.equal((await answer(`${ID}/9`, { correct: true })).statusCode, 404);

  rows = () => [{ due_at: "2027-01-01T00:00:00Z" }];
  assert.equal((await answer(`${ID}/2`, { correct: false })).statusCode, 200);
  assert.deepEqual(calls.query.at(-1)!.params, [ID, 2, false]);
});

test("luyện tập: bỏ hẳn câu không phải bài tập", async () => {
  const skip = (path: string) => app.inject({ method: "DELETE", url: `/practice/${path}`, headers });
  assert.equal((await skip("abc/0")).statusCode, 400);
  assert.equal((await skip(`${ID}/-1`)).statusCode, 400);
  assert.equal(calls.query.length, 0);
  assert.equal((await skip(`${ID}/9`)).statusCode, 404);

  rows = () => [{ submission_id: ID }];
  assert.equal((await skip(`${ID}/2`)).statusCode, 200);
  assert.deepEqual(calls.query.at(-1)!.params, [ID, 2]);
});

test("luyện tập: hoàn tác câu đã bỏ, 404 khi câu chưa bị bỏ", async () => {
  const restore = (path: string) => app.inject({ method: "POST", url: `/practice/${path}/restore`, headers });
  assert.equal((await restore("abc/0")).statusCode, 400);
  assert.equal(calls.query.length, 0);
  assert.equal((await restore(`${ID}/1`)).statusCode, 404);

  rows = () => [{ due_at: "2027-01-01T00:00:00Z" }];
  assert.equal((await restore(`${ID}/1`)).statusCode, 200);
  assert.deepEqual(calls.query.at(-1)!.params, [ID, 1]);
});

test("luyện tập: lọc theo loại lỗi, từ chối loại sai định dạng", async () => {
  const list = (query: string) => app.inject({ url: `/practice${query}`, headers });
  for (const bad of ["?type=", "?type=a'b", "?type=a&type=b"]) assert.equal((await list(bad)).statusCode, 400, bad);
  assert.equal(calls.query.length, 0);
  assert.equal((await list("?type=word_order")).statusCode, 200);
  assert.deepEqual(calls.query[0].params, ["word_order"]);
  calls.query = [];
  assert.deepEqual((await list("")).json(), { total: 0, types: [], nextDueAt: null, items: [] });
  assert.deepEqual(calls.query[0].params, [null]);
});

test("thông báo: chỉ nhận máy chủ thông báo của trình duyệt", async () => {
  const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
  const subscribe = (endpoint: string, k: object = keys) =>
    app.inject({ method: "POST", url: "/push/subscriptions", headers, payload: { endpoint, keys: k } });
  for (const bad of [
    "http://web.push.apple.com/x",
    "https://web.push.apple.com.evil.test/x",
    "https://evilpush.apple.com.test/x",
    "https://notpush.apple.com/x",
    "https://redis:6379/",
    "abc",
  ]) {
    assert.equal((await subscribe(bad)).statusCode, 400, bad);
  }
  assert.equal((await subscribe("https://web.push.apple.com/x", { auth: "a" })).statusCode, 400);
  assert.equal(calls.query.length, 0);
  assert.equal((await subscribe("https://web.push.apple.com/x")).statusCode, 200);
  assert.equal((await subscribe("https://fcm.googleapis.com/fcm/send/x")).statusCode, 200);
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

test("Postgres ngắt kết nối đang rảnh thì API không sập", () => {
  mock.method(console, "warn", () => {});
  assert.doesNotThrow(() => db.emit("error", new Error("terminating connection"), undefined as never));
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

test("trace: các bước nằm trong request, và job mang theo mã trace cho worker", async () => {
  await upload("image/png");
  const done = spans.getFinishedSpans();
  const request = done.find((s) => s.name === "POST /submissions");
  assert.ok(request);
  assert.equal(request.attributes["http.response.status_code"], 202);

  const { traceId, spanId } = request.spanContext();
  for (const name of ["storage put", "queue push"]) {
    const step = done.find((s) => s.name === name);
    assert.equal(step?.parentSpanContext?.spanId, spanId, name);
  }
  assert.ok(JSON.parse(calls.queue[0]).traceparent.includes(traceId));

  spans.reset();
  await app.inject("/healthz");
  assert.equal(spans.getFinishedSpans().length, 0, "kiểm tra sức khoẻ thì không ghi trace");
});

test("trace: body JSON vẫn giữ được trace", async () => {
  rows = (sql) => (sql.startsWith("SELECT status") ? [{ status: "done" }] : sql.startsWith("INSERT") ? [{ id: "m1" }] : []);
  await ask("Tại sao?");
  const request = spans.getFinishedSpans().find((s) => s.name === "POST /submissions/:id/messages");
  assert.ok(request);
  assert.ok(JSON.parse(calls.queue[0]).traceparent.includes(request.spanContext().traceId));
});

test("metrics: gộp theo mẫu route, không lộ qua cổng chính, Redis hỏng vẫn đọc được", async () => {
  await app.inject({ url: `/submissions/${ID}`, headers });
  mock.method(redis, "llen", async () => 7);
  let text = await registry.metrics();
  assert.match(text, /http_request_duration_seconds_count\{method="GET",route="\/submissions\/:id",status="404"\}/);
  assert.ok(!text.includes(ID));
  assert.match(text, /^queue_jobs_waiting 7$/m);

  mock.method(redis, "llen", async () => {
    throw new Error("redis down");
  });
  text = await registry.metrics();
  assert.doesNotMatch(text, /^queue_jobs_waiting \d/m);
  assert.match(text, /^process_cpu/m);

  assert.equal((await app.inject({ url: "/metrics", headers })).statusCode, 404);
});
