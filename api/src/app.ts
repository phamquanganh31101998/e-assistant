import Fastify, { type FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import { config } from "./config.js";
import { routes } from "./routes.js";

// Tách khỏi index.ts để test gọi được các route mà không cần mở cổng.
export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: config.logLevel } }); // log JSON ra stdout
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1 } });
  await app.register(routes);
  return app;
}
