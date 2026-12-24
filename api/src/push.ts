import type { FastifyInstance } from "fastify";
import { db } from "./clients.js";

// Worker sẽ gửi request tới địa chỉ này, nên chỉ nhận máy chủ thông báo của các trình duyệt.
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && url.port === "" && PUSH_HOSTS.test(url.hostname);
}

const isKey = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{16,200}={0,2}$/.test(value);

type Subscription = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined;

export async function push(app: FastifyInstance): Promise<void> {
  app.get("/push/key", async (_req, reply) => {
    const { rows } = await db.query("SELECT public_key FROM push_keys");
    if (rows.length === 0) return reply.code(503).send({ error: "Push is not ready" }); // worker chưa chạy lần nào
    return { key: rows[0].public_key };
  });

  app.post<{ Body: Subscription }>("/push/subscriptions", async (req, reply) => {
    const { endpoint, keys } = req.body ?? {};
    if (!isPushEndpoint(endpoint) || !isKey(keys?.p256dh) || !isKey(keys?.auth)) {
      return reply.code(400).send({ error: "Invalid push subscription" });
    }
    await db.query(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES ($1, $2, $3)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [endpoint, keys.p256dh, keys.auth],
    );
    return { status: "ok" };
  });

  app.delete<{ Body: Subscription }>("/push/subscriptions", async (req, reply) => {
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== "string") return reply.code(400).send({ error: "Field 'endpoint' is required" });
    await db.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [endpoint]);
    return { status: "ok" };
  });
}
