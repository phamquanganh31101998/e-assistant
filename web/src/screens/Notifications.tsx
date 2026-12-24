import { useEffect, useState } from "react";
import { isPushOn, pushSupported, turnPushOff, turnPushOn } from "../push.ts";

// onlyOffer: chỉ hiện lời mời bật (màn hình đang chữa bài), đã bật rồi thì không hiện gì.
export function Notifications({ onlyOffer = false }: { onlyOffer?: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let gone = false;
    isPushOn()
      .catch(() => null)
      .then((value) => { if (!gone) setOn(value); });
    return () => { gone = true; };
  }, []);

  if (!pushSupported()) {
    return onlyOffer ? null : <p className="muted">Muốn nhận thông báo khi chữa xong, app cần chạy qua HTTPS và mở từ Màn hình chính.</p>;
  }
  if (on === null || (on && onlyOffer)) return null;

  async function toggle() {
    setBusy(true);
    setError("");
    try {
      if (on) {
        await turnPushOff();
        setOn(false);
      } else if (await turnPushOn()) {
        setOn(true);
      } else {
        setError("Thông báo đang bị chặn. Cho phép lại trong phần Cài đặt của điện thoại.");
      }
    } catch {
      setError("Chưa đổi được cài đặt thông báo. Kiểm tra kết nối rồi thử lại.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button disabled={busy} onClick={toggle}>{on ? "Tắt thông báo" : "Báo khi chữa xong"}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
