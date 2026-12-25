import assert from "node:assert/strict";
import { test } from "node:test";
import { toTrend } from "./stats.ts";

const month = (m: string, words: number, mistakes: number) => ({ month: m, words, mistakes });

test("xu hướng: tính lỗi trên 100 từ, bỏ tháng trống ở đầu, giữ tháng trống ở giữa", () => {
  const months = [month("2026-09", 0, 0), month("2026-10", 200, 10), month("2026-11", 0, 0), month("2026-12", 50, 0)];
  assert.deepEqual(toTrend(months), [
    { month: "Th 10", rate: 5 },
    { month: "Th 11", rate: null },
    { month: "Th 12", rate: 0 },
  ]);
});

test("xu hướng: chưa có bài nào thì trống", () => {
  assert.deepEqual(toTrend([month("2026-12", 0, 0)]), []);
});
