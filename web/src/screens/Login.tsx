import { type FormEvent, useState } from "react";
import { HttpError, login } from "../api.ts";

function message(err: unknown): string {
  if (err instanceof HttpError && err.status === 401) return "Mật khẩu không đúng.";
  if (err instanceof HttpError && err.status === 429) return "Nhập sai quá nhiều lần. Đợi 15 phút rồi thử lại.";
  return "Chưa đăng nhập được. Kiểm tra kết nối tới máy chủ rồi thử lại.";
}

export function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(password);
      onDone();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>Chữa bài tiếng Anh</h1>
      <form className="ask" onSubmit={submit}>
        <label htmlFor="password">Mật khẩu</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || !password}>{busy ? "Đang đăng nhập…" : "Đăng nhập"}</button>
      </form>
    </main>
  );
}
