// Vùng cắt tính theo tỉ lệ (0–1) của ảnh đã xoay, nên không phụ thuộc cỡ hiển thị.
export interface Rect { x: number; y: number; w: number; h: number }

export const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };
const MIN = 0.1;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export type Grip = "nw" | "ne" | "sw" | "se" | "move";

export function drag(r: Rect, grip: Grip, dx: number, dy: number): Rect {
  if (grip === "move") return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) };
  let { x, y } = r;
  let right = r.x + r.w;
  let bottom = r.y + r.h;
  if (grip.endsWith("w")) x = clamp(x + dx, 0, right - MIN);
  else right = clamp(right + dx, x + MIN, 1);
  if (grip.startsWith("n")) y = clamp(y + dy, 0, bottom - MIN);
  else bottom = clamp(bottom + dy, y + MIN, 1);
  return { x, y, w: right - x, h: bottom - y };
}

// Xoay ảnh 90° theo chiều kim đồng hồ thì vùng cắt xoay theo.
export const rotate = (r: Rect): Rect => ({ x: 1 - r.y - r.h, y: r.x, w: r.h, h: r.w });
