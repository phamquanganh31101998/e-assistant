// Service worker: mở được app và xem lại bài khi mất mạng, và nhận thông báo đẩy.
// Tên cache "data" cũng được dùng ở src/offline.ts để xoá dữ liệu.
const SHELL = "shell";
const DATA = "data";
const SLOW_MS = 4000; // mạng chậm hơn mức này mà đã có bản lưu thì dùng bản lưu

self.addEventListener("install", (event) => {
  event.waitUntil(fetch("/").then(saveShell).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Lưu trang chính cùng các file JS, CSS của nó, và bỏ file của bản cũ. Font được lưu dần khi dùng tới.
async function saveShell(response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const html = await response.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  const cache = await caches.open(SHELL);
  const have = (await cache.keys()).map((r) => new URL(r.url).pathname);
  await cache.addAll(files.filter((f) => !have.includes(f)));
  await cache.put("/", response);
  await Promise.all(have.filter((f) => /\.(js|css)$/.test(f) && !files.includes(f)).map((f) => cache.delete(f)));
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(page(event));
  } else if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request, SHELL));
  } else if (/^\/api\/submissions\/[^/]+\/image$/.test(url.pathname)) {
    event.respondWith(cacheFirst(request, DATA)); // ảnh không bao giờ đổi
  } else if (/^\/api\/submissions(\/|$)/.test(url.pathname)) {
    event.respondWith(networkFirst(event));
  }
});

async function page(event) {
  const saved = await caches.match("/", { cacheName: SHELL });
  try {
    const response = await fetchInTime(event.request, saved);
    if (response.ok) event.waitUntil(saveShell(response.clone()).catch(() => {}));
    return isDown(response) && saved ? saved : response;
  } catch (err) {
    if (saved) return saved;
    throw err;
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const saved = await cache.match(request.url);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) await cache.put(request.url, response.clone());
  return response;
}

async function networkFirst(event) {
  const { url } = event.request;
  const cache = await caches.open(DATA);
  const saved = await cache.match(url);
  try {
    const response = await fetchInTime(event.request, saved);
    if (response.ok) event.waitUntil(cache.put(url, response.clone()));
    // Bài đã bị xoá (có thể từ thiết bị khác) thì không giữ bản lưu nữa.
    if (response.status === 404) event.waitUntil(cache.delete(url));
    return isDown(response) && saved ? markSaved(saved) : response;
  } catch (err) {
    if (saved && !event.request.signal.aborted) return markSaved(saved);
    throw err;
  }
}

// nginx trả các mã này khi API không chạy.
const isDown = (response) => [502, 503, 504].includes(response.status);

function fetchInTime(request, saved) {
  if (!saved) return fetch(request);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("slow network")), SLOW_MS);
    fetch(request).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

// Web đọc header này để báo là đang xem bản đã lưu.
function markSaved(response) {
  const headers = new Headers(response.headers);
  headers.set("X-Saved-Copy", "1");
  return new Response(response.body, { status: response.status, headers });
}

self.addEventListener("push", (event) => {
  const { id, title, body } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, { body, tag: id, icon: "/icon-180.png", data: { hash: `#/bai/${id}` } }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { hash } = event.notification.data;
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (!open) return self.clients.openWindow(`/${hash}`);
      open.postMessage({ hash }); // app đang mở thì chuyển màn hình, không tải lại
      return open.focus();
    })(),
  );
});
