import { buildApp } from "./app.js";
import { config } from "./config.js";
import { db, ensureBucket, redis } from "./clients.js";
import { serveMetrics } from "./metrics.js";
import { stopTracing } from "./telemetry.js";

const app = await buildApp();

await ensureBucket();
await app.listen({ host: "0.0.0.0", port: config.port });
const metricsServer = serveMetrics(config.metricsPort);

// Graceful shutdown: ngừng nhận request mới, xử lý nốt request đang chạy, rồi đóng kết nối.
let shuttingDown = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "shutting down");
    try {
      await app.close();
      metricsServer.close();
      await Promise.all([db.end(), redis.quit(), stopTracing()]);
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "error during shutdown");
      process.exit(1);
    }
  });
}
