import type { FastifyInstance } from "fastify";
import { db } from "./clients.js";
import { UUID } from "./routes.js";

const BATCH = 20;

export async function practice(app: FastifyInstance): Promise<void> {
  // Các câu tới hạn: câu đã luyện trước, rồi tới câu chưa luyện của bài mới nhất.
  app.get("/practice", async () => {
    const [due, next] = await Promise.all([
      db.query(
        `SELECT c.submission_id, (m.ord - 1)::int AS mistake_index,
                c.result->>'original_text' AS original_text, c.result->'mistakes' AS mistakes,
                (count(*) OVER ())::int AS total
           FROM corrections c
           JOIN submissions s ON s.id = c.submission_id
          CROSS JOIN LATERAL jsonb_array_elements(
                  CASE jsonb_typeof(c.result->'mistakes') WHEN 'array' THEN c.result->'mistakes' ELSE '[]' END
                ) WITH ORDINALITY AS m (mistake, ord)
           LEFT JOIN practice p ON p.submission_id = c.submission_id AND p.mistake_index = m.ord - 1
          WHERE (p.due_at IS NULL OR p.due_at <= now())
            AND btrim(m.mistake->>'original') <> ''
            AND m.mistake->>'original' <> m.mistake->>'corrected'
          ORDER BY p.due_at NULLS LAST, s.created_at DESC, m.ord
          LIMIT ${BATCH}`,
      ),
      db.query("SELECT min(due_at) AS next_due_at FROM practice WHERE due_at > now() AND due_at < 'infinity'"),
    ]);
    return {
      total: due.rows[0]?.total ?? 0,
      nextDueAt: next.rows[0]?.next_due_at ?? null,
      items: due.rows.map((r) => ({
        submissionId: r.submission_id,
        mistakeIndex: r.mistake_index,
        originalText: r.original_text,
        mistakes: r.mistakes,
      })),
    };
  });

  // Đúng thì giãn dần (1, 3, 7, 14, 30, 60 ngày), sai thì 10 phút sau gặp lại và đếm lại từ đầu.
  app.post<{ Params: { id: string; index: string }; Body: { correct?: unknown } | undefined }>(
    "/practice/:id/:index",
    async (req, reply) => {
      const { id, index } = req.params;
      const correct = req.body?.correct;
      if (!UUID.test(id) || !/^\d{1,4}$/.test(index)) return reply.code(400).send({ error: "Invalid id" });
      if (typeof correct !== "boolean") return reply.code(400).send({ error: "Field 'correct' must be a boolean" });

      const { rows } = await db.query(
        `INSERT INTO practice AS p (submission_id, mistake_index, streak, due_at)
         SELECT submission_id, $2::int, CASE WHEN $3::boolean THEN 1 ELSE 0 END,
                now() + CASE WHEN $3::boolean THEN interval '1 day' ELSE interval '10 minutes' END
           FROM corrections
          WHERE submission_id = $1 AND result->'mistakes'->($2::int) IS NOT NULL
         ON CONFLICT (submission_id, mistake_index) DO UPDATE
            SET streak = CASE WHEN $3::boolean THEN p.streak + 1 ELSE 0 END,
                due_at = CASE WHEN p.due_at = 'infinity' THEN p.due_at -- đã bỏ hẳn thì giữ nguyên
                  WHEN $3::boolean THEN now() + (ARRAY[1, 3, 7, 14, 30, 60])[least(p.streak + 1, 6)] * interval '1 day'
                  ELSE now() + interval '10 minutes' END
         RETURNING due_at`,
        [id, Number(index), correct],
      );
      if (rows.length === 0) return reply.code(404).send({ error: "Not found" });
      return { dueAt: rows[0].due_at };
    },
  );

  // Không phải bài tập (AI trích nhầm từ ảnh): bỏ hẳn, không bao giờ tới hạn nữa.
  app.delete<{ Params: { id: string; index: string } }>("/practice/:id/:index", async (req, reply) => {
    const { id, index } = req.params;
    if (!UUID.test(id) || !/^\d{1,4}$/.test(index)) return reply.code(400).send({ error: "Invalid id" });

    const { rows } = await db.query(
      `INSERT INTO practice (submission_id, mistake_index, streak, due_at)
       SELECT submission_id, $2::int, 0, 'infinity'
         FROM corrections
        WHERE submission_id = $1 AND result->'mistakes'->($2::int) IS NOT NULL
       ON CONFLICT (submission_id, mistake_index) DO UPDATE SET due_at = 'infinity'
       RETURNING submission_id`,
      [id, Number(index)],
    );
    if (rows.length === 0) return reply.code(404).send({ error: "Not found" });
    return { skipped: true };
  });
}
