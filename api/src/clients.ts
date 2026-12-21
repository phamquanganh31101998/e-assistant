import pg from "pg";
import { Redis } from "ioredis";
import { CreateBucketCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { config } from "./config.js";

export const db = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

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
  await s3.send(new PutObjectCommand({ Bucket: config.s3.bucket, Key: key, Body: body, ContentType: contentType }));
}

export async function enqueue(submissionId: string): Promise<void> {
  await redis.lpush(config.queueName, JSON.stringify({ submissionId, enqueuedAt: new Date().toISOString() }));
}
