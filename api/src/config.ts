// Mọi cấu hình đọc từ biến môi trường (12-factor). Thiếu biến bắt buộc thì dừng ngay khi khởi động.
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  logLevel: process.env.LOG_LEVEL ?? "info",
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
