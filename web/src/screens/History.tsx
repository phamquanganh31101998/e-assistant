import { useEffect, useState } from "react";
import { type HistoryItem, listSubmissions, LOGGED_OUT, logout } from "../api.ts";

const formatDate = new Intl.DateTimeFormat("vi-VN", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

function summary(item: HistoryItem): string {
  if (item.status === "failed") return "Không chữa được";
  if (item.status !== "done") return "Đang chữa";
  return item.mistakeCount ? `${item.mistakeCount} lỗi` : "Không có lỗi";
}

export function History() {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [logoutError, setLogoutError] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    setError(false);
    listSubmissions(ctrl.signal)
      .then((r) => setItems(r.items))
      .catch(() => { if (!ctrl.signal.aborted) setError(true); });
    return () => ctrl.abort();
  }, [attempt]);

  async function leave() {
    try {
      await logout();
      window.dispatchEvent(new Event(LOGGED_OUT));
    } catch {
      setLogoutError(true); // cookie chỉ server xoá được, nên chưa báo là đã đăng xuất
    }
  }

  return (
    <>
      <h1>Bài đã chữa</h1>
      {error ? (
        <div className="error" role="alert">
          <p>Không tải được danh sách. Kiểm tra kết nối tới máy chủ.</p>
          <button onClick={() => setAttempt(attempt + 1)}>Tải lại</button>
        </div>
      ) : items === null ? (
        <p className="muted">Đang tải…</p>
      ) : items.length === 0 ? (
        <p>Chưa có bài nào. <a href="#/">Chụp bài đầu tiên</a></p>
      ) : (
        <ul className="history">
          {items.map((item) => (
            <li key={item.id}>
              <a href={`#/bai/${item.id}`}>
                <span className="excerpt">{item.excerpt || "Bài chưa có nội dung"}</span>
                <span className="meta">
                  <time dateTime={item.createdAt}>{formatDate.format(new Date(item.createdAt))}</time>
                  <span className={item.mistakeCount || item.status === "failed" ? "red" : ""}>{summary(item)}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <div>
        <button onClick={leave}>Đăng xuất</button>
        {logoutError && <p className="error" role="alert">Chưa đăng xuất được. Kiểm tra kết nối rồi thử lại.</p>}
      </div>
    </>
  );
}
