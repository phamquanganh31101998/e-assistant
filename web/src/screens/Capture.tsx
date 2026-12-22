import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { createSubmission, MAX_TEXT } from "../api.ts";
import { toJpeg } from "../image.ts";

export function Capture() {
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  async function load(source: Blob, quarterTurns = 0) {
    setBusy(true);
    setError("");
    try {
      const blob = await toJpeg(source, quarterTurns);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setError("Không mở được ảnh này. Hãy chọn ảnh JPEG, PNG hoặc chụp lại.");
    } finally {
      setBusy(false);
    }
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // cho phép chọn lại đúng ảnh vừa chọn
    if (file) void load(file);
  }

  async function send() {
    if (!photo) return;
    setBusy(true);
    setError("");
    try {
      const { id } = await createSubmission(photo.blob, note);
      location.hash = `#/bai/${id}`;
    } catch {
      setError("Chưa gửi được bài. Kiểm tra kết nối tới máy chủ rồi gửi lại.");
      setBusy(false);
    }
  }

  return (
    <div className="capture">
      <h1>Chữa bài tiếng Anh</h1>

      {photo ? (
        <img className="photo" src={photo.url} alt="Ảnh bài làm sắp gửi" />
      ) : (
        <button className="paper empty-page" disabled={busy} onClick={() => camera.current?.click()}>
          Chụp trang bài làm của bạn. Để chữ nằm trọn trong khung và đủ sáng.
        </button>
      )}

      {error && <p className="error" role="alert">{error}</p>}

      <div className="row">
        {photo ? (
          <>
            <button disabled={busy} onClick={() => load(photo.blob, 1)}>Xoay ảnh</button>
            <button disabled={busy} onClick={() => setPhoto(null)}>Bỏ ảnh</button>
          </>
        ) : (
          <>
            <button className="primary" disabled={busy} onClick={() => camera.current?.click()}>Chụp ảnh</button>
            <button disabled={busy} onClick={() => library.current?.click()}>Chọn ảnh có sẵn</button>
          </>
        )}
      </div>

      <div className="ask">
        <label htmlFor="note">Yêu cầu thêm về tiếng Anh (không bắt buộc)</label>
        <textarea
          id="note"
          rows={2}
          maxLength={MAX_TEXT}
          placeholder="Ví dụ: Giải thích kỹ phần giới từ giúp mình"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {photo && (
          <button className="primary" disabled={busy} onClick={send}>{busy ? "Đang gửi…" : "Chữa bài này"}</button>
        )}
      </div>

      <input ref={camera} hidden type="file" accept="image/*" capture="environment" onChange={onPick} />
      <input ref={library} hidden type="file" accept="image/*" onChange={onPick} />
    </div>
  );
}
