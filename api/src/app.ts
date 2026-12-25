import Fastify, { type FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import { auth } from "./auth.js";
import { config } from "./config.js";
import { metrics } from "./metrics.js";
import { practice } from "./practice.js";
import { push } from "./push.js";
import { routes } from "./routes.js";
import { stats } from "./stats.js";
import { tracing } from "./telemetry.js";

// Tách khỏi index.ts để test gọi được các route mà không cần mở cổng.
export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: config.logLevel } }); // log JSON ra stdout
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1 } });
  tracing(app);
  metrics(app); // đứng trước auth để đếm cả request bị từ chối
  auth(app); // phải đứng trước các route để hook áp dụng cho tất cả
  await app.register(routes);
  await app.register(practice);
  await app.register(stats);
  await app.register(push);
  return app;
}
