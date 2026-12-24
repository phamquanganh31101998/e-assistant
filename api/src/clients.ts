import type { Readable } from "node:stream";
import pg from "pg";
import { Redis } from "ioredis";
import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { config } from "./config.js";
import { step, traceHeaders } from "./telemetry.js";

export const db = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
// Postgres khởi động lại thì kết nối đang rảnh bị ngắt. Không bắt lỗi này thì cả process sập;
// bắt lại là đủ, vì pool tự bỏ kết nối hỏng và mở kết nối mới ở truy vấn sau.
db.on("error", (err) => console.warn(JSON.stringify({ level: 40, msg: "idle postgres connection lost", error: err.message })));

// Mọi truy vấn đều hiện trong trace. Câu SQL chỉ có $1, $2, không có dữ liệu của người dùng.
const query = db.query.bind(db) as (sql: string, params?: unknown[]) => Promise<pg.QueryResult>;
db.query = ((sql: string, params?: unknown[]) =>
  step(`postgres ${sql.trim().split(/\s/, 1)[0]}`, { "db.system.name": "postgresql", "db.query.text": sql }, () => query(sql, params))) as typeof db.query;

export const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });

export const s3 = new S3Client({
  endpoint: config.s3.endpoint,
  region: config.s3.region,
  forcePathStyle: true, // cần cho S3-compatible storage chạy local (SeaweedFS, MinIO, ...)
  credentials: { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey },
});

export async function ensureBucket(): Promise<void> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: config.s3.bucket }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: config.s3.bucket }));
  }
}

export async function putImage(key: string, body: Buffer, contentType: string): Promise<void> {
  await step("storage put", { "image.bytes": body.length }, () =>
    s3.send(new PutObjectCommand({ Bucket: config.s3.bucket, Key: key, Body: body, ContentType: contentType })),
  );
}

export async function getImage(key: string): Promise<Readable> {
  const { Body } = await step("storage get", {}, () => s3.send(new GetObjectCommand({ Bucket: config.s3.bucket, Key: key })));
  return Body as Readable; // trong Node, Body luôn là Readable stream
}

export async function deleteImage(key: string): Promise<void> {
  await step("storage delete", {}, () => s3.send(new DeleteObjectCommand({ Bucket: config.s3.bucket, Key: key })));
}

// Có messageId là job trả lời câu hỏi tiếp theo, không có là job chữa bài.
export async function enqueue(job: { submissionId: string; messageId?: string }): Promise<void> {
  await step("queue push", {}, () =>
    redis.lpush(config.queueName, JSON.stringify({ ...job, ...traceHeaders(), enqueuedAt: new Date().toISOString() })),
  );
}
