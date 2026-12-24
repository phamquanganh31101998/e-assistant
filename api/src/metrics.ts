import { createServer, type Server } from "node:http";
import type { FastifyInstance } from "fastify";
import { collectDefaultMetrics, Gauge, Histogram, Registry } from "prom-client";
import { redis } from "./clients.js";
import { config } from "./config.js";

export const registry = new Registry();
collectDefaultMetrics({ register: registry }); // CPU, RAM, độ trễ event loop

// Histogram tự có thêm _count, nên đếm được cả số request và số lỗi.
const requests = new Histogram({
  name: "http_request_duration_seconds",
  help: "Time to answer HTTP requests",
  labelNames: ["method", "route", "status"] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

new Gauge({
  name: "queue_jobs_waiting",
  help: "Jobs waiting in the queue",
  registers: [registry],
  async collect() {
    // Redis hỏng thì bỏ riêng số này, các số khác vẫn phải xem được.
    try {
      this.set(await redis.llen(config.queueName));
    } catch {
      this.remove();
    }
  },
});

export function metrics(app: FastifyInstance): void {
  app.addHook("onResponse", async (req, reply) => {
    // Dùng mẫu route (/submissions/:id), không dùng địa chỉ thật: mỗi id một nhãn thì Prometheus phình rất nhanh.
    const route = req.routeOptions.url ?? "unknown";
    requests.observe({ method: req.method, route, status: reply.statusCode }, reply.elapsedTime / 1000);
  });
}

// Cổng riêng, không qua nginx, nên từ điện thoại hay Internet không gọi được.
export function serveMetrics(port: number): Server {
  return createServer(async (_req, res) => {
    try {
      const body = await registry.metrics();
      res.setHeader("Content-Type", registry.contentType).end(body);
    } catch {
      res.writeHead(500).end();
    }
  }).listen(port, "0.0.0.0");
}
