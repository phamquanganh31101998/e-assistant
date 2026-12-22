import { createHash, createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { config } from "./config.js";
import { redis } from "./clients.js";

const COOKIE = "session";
const SESSION_SECONDS = 90 * 24 * 60 * 60;

const MAX_ATTEMPTS = 10;
const WINDOW_SECONDS = 15 * 60;
const ATTEMPTS_KEY = "login:attempts";

// Route không cần đăng nhập. Mọi route khác, kể cả route thêm sau này, đều bị khoá.
const PUBLIC_ROUTES = new Set(["/healthz", "/readyz", "/login", "/logout"]);

// Khoá ký suy ra từ mật khẩu, nên đổi mật khẩu là mọi thiết bị phải đăng nhập lại.
const signingKey = scryptSync(config.appPassword, "e-assistant-session", 32);

const sign = (expires: string) => createHmac("sha256", signingKey).update(expires).digest("base64url");

// Băm trước để hai bên luôn dài bằng nhau, timingSafeEqual yêu cầu vậy.
const sha256 = (value: string) => createHash("sha256").update(value).digest();
const safeEqual = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

// Phiên không lưu ở server: cookie gồm thời điểm hết hạn và chữ ký của nó.
export function createSession(now = Date.now()): string {
  const expires = String(Math.floor(now / 1000) + SESSION_SECONDS);
  return `${expires}.${sign(expires)}`;
}

export function isValidSession(token: string, now = Date.now()): boolean {
  const [expires, signature, ...rest] = token.split(".");
  if (!expires || !signature || rest.length > 0) return false;
  return safeEqual(signature, sign(expires)) && Number(expires) * 1000 > now;
}

function setCookie(reply: FastifyReply, value: string, maxAge: number): void {
  const secure = config.cookieSecure ? "; Secure" : "";
  reply.header("Set-Cookie", `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`);
}

function readCookie(header: string | undefined): string {
  const pair = header?.split(";").find((part) => part.trim().startsWith(`${COOKIE}=`));
  return pair ? pair.trim().slice(COOKIE.length + 1) : "";
}

// Đếm chung cho mọi địa chỉ IP: app chỉ có một người dùng, và đổi IP để đoán tiếp cũng không được.
async function countAttempt(): Promise<number> {
  const results = await redis.multi().set(ATTEMPTS_KEY, 0, "EX", WINDOW_SECONDS, "NX").incr(ATTEMPTS_KEY).exec();
  const [err, count] = results?.[1] ?? [new Error("no reply from Redis"), null];
  if (err) throw err;
  return Number(count);
}

export function auth(app: FastifyInstance): void {
  app.addHook("onRequest", async (req, reply) => {
    if (PUBLIC_ROUTES.has(req.routeOptions.url ?? "")) return;
    if (!isValidSession(readCookie(req.headers.cookie))) return reply.code(401).send({ error: "Login required" });
  });

  app.post<{ Body: { password?: unknown } | undefined }>("/login", async (req, reply) => {
    const password = req.body?.password;
    if (typeof password !== "string") return reply.code(400).send({ error: "Field 'password' is required" });

    if ((await countAttempt()) > MAX_ATTEMPTS) {
      req.log.warn("too many login attempts");
      return reply.code(429).header("Retry-After", WINDOW_SECONDS).send({ error: "Too many attempts" });
    }
    if (!safeEqual(password, config.appPassword)) {
      req.log.warn("wrong password");
      return reply.code(401).send({ error: "Wrong password" });
    }
    await redis.del(ATTEMPTS_KEY);
    setCookie(reply, createSession(), SESSION_SECONDS);
    return { status: "ok" };
  });

  app.post("/logout", async (_req, reply) => {
    setCookie(reply, "", 0);
    return { status: "ok" };
  });

  // Web gọi lúc mở app để biết đã đăng nhập chưa. Gia hạn luôn, nên dùng đều thì không phải nhập lại mật khẩu.
  app.get("/session", async (_req, reply) => {
    setCookie(reply, createSession(), SESSION_SECONDS);
    return { status: "ok" };
  });
}
