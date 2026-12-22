import assert from "node:assert/strict";
import { after, afterEach, beforeEach, mock, test } from "node:test";

const PASSWORD = "test-password";
Object.assign(process.env, {
  LOG_LEVEL: "silent",
  APP_PASSWORD: PASSWORD,
  DATABASE_URL: "postgres://test:test@127.0.0.1:1/test",
  REDIS_URL: "redis://127.0.0.1:1",
  S3_ENDPOINT: "http://127.0.0.1:1",
  S3_BUCKET: "test",
});
const { db, redis } = await import("./clients.js");
redis.on("error", () => {});
redis.disconnect();
const { buildApp } = await import("./app.js");
const { createSession, isValidSession } = await import("./auth.js");
const app = await buildApp();

let attempts = 0;
let queries = 0;
beforeEach(() => {
  attempts = 0;
  queries = 0;
  const chain = { set: () => chain, incr: () => chain, exec: async () => [[null, "OK"], [null, ++attempts]] };
  mock.method(redis, "multi", () => chain);
  mock.method(redis, "del", async () => (attempts = 0));
  mock.method(db, "query", async () => {
    queries++;
    return { rows: [] };
  });
});
afterEach(() => mock.restoreAll());
after(() => app.close());

const login = (password: unknown) => app.inject({ method: "POST", url: "/login", payload: { password } });

const ID = "3f2b8c1e-0000-4000-8000-000000000001";

test("chưa đăng nhập: mọi route dữ liệu trả 401 và không đụng tới database", async () => {
  const routes = [
    ["GET", "/submissions"],
    ["POST", "/submissions"],
    ["GET", `/submissions/${ID}`],
    ["HEAD", `/submissions/${ID}`],
    ["GET", `/submissions/${ID}/image`],
    ["GET", `/submissions/${ID}/messages`],
    ["POST", `/submissions/${ID}/messages`],
    ["GET", "/session"],
  ] as const;
  for (const [method, url] of routes) {
    assert.equal((await app.inject({ method, url })).statusCode, 401, `${method} ${url}`);
    assert.equal((await app.inject({ method, url, headers: { cookie: "session=1.x" } })).statusCode, 401);
  }
  assert.equal(queries, 0);
  assert.equal((await app.inject("/healthz")).statusCode, 200);
});

test("đăng nhập đúng: cookie dùng được cho các route khác", async () => {
  const res = await login(PASSWORD);
  assert.equal(res.statusCode, 200);
  const cookie = String(res.headers["set-cookie"]);
  assert.match(cookie, /; HttpOnly; SameSite=Lax$/);
  const headers = { cookie: `khac=1; ${cookie.split(";")[0]}` };
  assert.equal((await app.inject({ url: "/submissions", headers })).statusCode, 200);
  assert.match(String((await app.inject({ url: "/session", headers })).headers["set-cookie"]), /^session=\d+\./);
});

test("đăng nhập sai: 401, không có cookie; thiếu mật khẩu: 400", async () => {
  const res = await login("sai mật khẩu");
  assert.equal(res.statusCode, 401);
  assert.equal(res.headers["set-cookie"], undefined);
  assert.equal((await login(undefined)).statusCode, 400);
});

test("sai 10 lần thì khoá, kể cả khi lần sau nhập đúng", async () => {
  for (let i = 0; i < 10; i++) assert.equal((await login("sai")).statusCode, 401);
  const res = await login(PASSWORD);
  assert.equal(res.statusCode, 429);
  assert.ok(res.headers["retry-after"]);
});

test("đăng nhập đúng thì đếm lại từ đầu", async () => {
  for (let i = 0; i < 9; i++) await login("sai");
  assert.equal((await login(PASSWORD)).statusCode, 200);
  assert.equal((await login("sai")).statusCode, 401);
});

test("đăng xuất xoá cookie", async () => {
  const res = await app.inject({ method: "POST", url: "/logout" });
  assert.match(String(res.headers["set-cookie"]), /^session=; Path=\/; Max-Age=0;/);
});

test("phiên: từ chối khi hết hạn hoặc bị sửa", () => {
  const token = createSession();
  assert.ok(isValidSession(token));
  assert.ok(!isValidSession(token, Date.now() + 91 * 24 * 60 * 60 * 1000));
  const [expires, signature] = token.split(".");
  for (const bad of ["", ".", `${Number(expires) + 1}.${signature}`, `${expires}.`, `${token}.x`, `NaN.${signature}`]) {
    assert.ok(!isValidSession(bad), bad);
  }
});
