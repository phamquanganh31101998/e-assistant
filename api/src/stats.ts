import type { FastifyInstance } from "fastify";
import { db } from "./clients.js";
import { IS_EXERCISE, MISTAKES } from "./practice.js";

const MONTHS = 6;
const THIS_MONTH = "date_trunc('month', now() AT TIME ZONE 'Asia/Ho_Chi_Minh')";
// Câu đã đánh dấu "không phải là bài tập" thì không phải lỗi thật.
const REAL = `${IS_EXERCISE} AND p.due_at IS DISTINCT FROM 'infinity'`;

export async function stats(app: FastifyInstance): Promise<void> {
  app.get("/stats", async () => {
    const [types, months] = await Promise.all([
      db.query(
        `SELECT m.mistake->>'type' AS type, count(*)::int AS count
           FROM ${MISTAKES}
          WHERE ${REAL}
          GROUP BY 1 ORDER BY 2 DESC, 1`,
      ),
      // Kèm số từ để tính tỉ lệ: viết nhiều hơn thì số lỗi nhiều hơn, không có nghĩa là kém đi.
      db.query(
        `WITH wrong AS (SELECT c.submission_id, count(*) AS n FROM ${MISTAKES} WHERE ${REAL} GROUP BY 1),
              essays AS (
                SELECT date_trunc('month', s.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh') AS month,
                       regexp_count(c.result->>'original_text', '\\S+') AS words, coalesce(w.n, 0) AS mistakes
                  FROM corrections c
                  JOIN submissions s ON s.id = c.submission_id
                  LEFT JOIN wrong w ON w.submission_id = c.submission_id
              )
         SELECT to_char(g.month, 'YYYY-MM') AS month,
                coalesce(sum(e.words), 0)::int AS words, coalesce(sum(e.mistakes), 0)::int AS mistakes
           FROM generate_series(${THIS_MONTH} - interval '${MONTHS - 1} months', ${THIS_MONTH}, interval '1 month') AS g (month)
           LEFT JOIN essays e ON e.month = g.month
          GROUP BY g.month ORDER BY g.month`,
      ),
    ]);
    return { types: types.rows, months: months.rows };
  });
}
