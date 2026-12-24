import { getSubmission, listMessages, type HistoryItem } from "./api.ts";

const DATA = "data"; // trùng tên trong public/sw.js
const PREFETCH = 20;

export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) return; // trình duyệt chỉ cho dùng khi có HTTPS hoặc localhost
  void navigator.serviceWorker.register("/sw.js").catch((err: unknown) => console.warn("service worker", err));
  navigator.serviceWorker.addEventListener("message", (e: MessageEvent<{ hash: string }>) => { location.hash = e.data.hash; });
}

// Tải sẵn các bài gần đây để xem được khi mất mạng dù chưa mở. Service worker tự lưu lại.
export async function prefetch(items: HistoryItem[], signal: AbortSignal): Promise<void> {
  if (!navigator.serviceWorker?.controller) return;
  const cache = await caches.open(DATA);
  for (const { id } of items.filter((i) => i.status === "done").slice(0, PREFETCH)) {
    if (signal.aborted) return;
    if (await cache.match(`/api/submissions/${id}`)) continue;
    await Promise.all([getSubmission(id, signal), listMessages(id, signal)]);
  }
}

// Đăng xuất: xoá hết bài đã lưu trên máy.
export async function forgetAll(): Promise<void> {
  if ("caches" in window) await caches.delete(DATA);
}

export async function forget(id: string): Promise<void> {
  if (!("caches" in window)) return;
  const cache = await caches.open(DATA);
  const urls = (await cache.keys()).map((r) => r.url);
  // Xoá cả danh sách lịch sử, để lúc mất mạng không còn thấy bài đã xoá.
  await Promise.all(urls.filter((u) => u.includes(id) || /\/submissions(\?|$)/.test(u)).map((u) => cache.delete(u)));
}
