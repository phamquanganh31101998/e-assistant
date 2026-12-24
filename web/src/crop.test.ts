import assert from "node:assert/strict";
import { test } from "node:test";
import { drag, FULL, type Rect, rotate } from "./crop.ts";

const near = (a: Rect, b: Rect) =>
  (["x", "y", "w", "h"] as const).forEach((k) => assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k}: ${a[k]} khác ${b[k]}`));

test("kéo góc: góc đối diện đứng yên, không ra ngoài ảnh, không nhỏ quá", () => {
  near(drag(FULL, "nw", 0.2, 0.1), { x: 0.2, y: 0.1, w: 0.8, h: 0.9 });
  near(drag(FULL, "se", 0.5, -0.4), { x: 0, y: 0, w: 1, h: 0.6 });
  near(drag(FULL, "ne", -5, 5), { x: 0, y: 0.9, w: 0.1, h: 0.1 });
});

test("kéo cả khung: giữ nguyên cỡ và dừng ở mép ảnh", () => {
  near(drag({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, "move", 1, -1), { x: 0.5, y: 0, w: 0.5, h: 0.5 });
});

test("xoay 4 lần thì vùng cắt về chỗ cũ", () => {
  const r = { x: 0.1, y: 0.2, w: 0.3, h: 0.6 };
  near(rotate(r), { x: 0.2, y: 0.1, w: 0.6, h: 0.3 });
  near(rotate(rotate(rotate(rotate(r)))), r);
});
