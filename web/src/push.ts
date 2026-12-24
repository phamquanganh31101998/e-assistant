import { pushKey, savePushSubscription, deletePushSubscription } from "./api.ts";

// iPhone chỉ có thông báo khi app chạy qua HTTPS và mở từ Màn hình chính.
export const pushSupported = () =>
  window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function toBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const current = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null;

export async function isPushOn(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  const subscription = await current();
  if (!subscription) return false;
  // Server đổi khoá (vd dựng lại database) thì đăng ký cũ không nhận được gì nữa, coi như đang tắt.
  const key = toBytes((await pushKey()).key);
  const used = new Uint8Array(subscription.options.applicationServerKey ?? new ArrayBuffer(0));
  if (used.length !== key.length || used.some((b, i) => b !== key[i])) return false;
  await savePushSubscription(subscription); // server có thể đã xoá thiết bị này
  return true;
}

// Trả về false khi người dùng không cho phép.
export async function turnPushOn(): Promise<boolean> {
  if ((await Notification.requestPermission()) !== "granted") return false; // iOS bắt gọi ngay sau cú chạm
  const [registration, { key }] = await Promise.all([navigator.serviceWorker.ready, pushKey()]);
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  await savePushSubscription(
    await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key) }),
  );
  return true;
}

export async function turnPushOff(): Promise<void> {
  if (!pushSupported()) return;
  const subscription = await current();
  if (!subscription) return;
  await subscription.unsubscribe();
  await deletePushSubscription(subscription.endpoint);
}
