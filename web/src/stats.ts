import type { Month } from "./api.ts";

export interface Point {
  month: string; // "Th 12"
  rate: number | null; // số lỗi trên 100 từ; null khi tháng đó không có bài
}

// Bỏ các tháng trước bài đầu tiên. Các tháng trống ở giữa thì giữ, để trục thời gian không bị đứt.
export function toTrend(months: Month[]): Point[] {
  const first = months.findIndex((m) => m.words > 0);
  if (first < 0) return [];
  return months.slice(first).map((m) => ({
    month: `Th ${Number(m.month.slice(5))}`,
    rate: m.words > 0 ? (m.mistakes / m.words) * 100 : null,
  }));
}
