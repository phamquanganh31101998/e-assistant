// Mọi cấu hình đọc từ biến môi trường (12-factor). Thiếu biến bắt buộc thì dừng ngay khi khởi động.
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

function password(name: string): string {
  const value = required(name);
  if (value.length < 12) throw new Error(`${name} must be at least 12 characters`);
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  metricsPort: Number(process.env.METRICS_PORT ?? 9464),
  logLevel: process.env.LOG_LEVEL ?? "info",
  appPassword: password("APP_PASSWORD"),
  cookieSecure: process.env.COOKIE_SECURE === "true", // bật khi chạy sau HTTPS
  databaseUrl: required("DATABASE_URL"),
  redisUrl: required("REDIS_URL"),
  queueName: process.env.QUEUE_NAME ?? "corrections",
  s3: {
    endpoint: required("S3_ENDPOINT"),
    region: process.env.S3_REGION ?? "us-east-1",
    bucket: required("S3_BUCKET"),
    accessKeyId: process.env.S3_ACCESS_KEY ?? "local",
    secretAccessKey: process.env.S3_SECRET_KEY ?? "local",
  },
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES ?? 10 * 1024 * 1024),
};

export const ALLOWED_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic"]);
