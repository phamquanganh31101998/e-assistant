import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { createSubmission, MAX_TEXT } from "../api.ts";
import { FULL, type Rect, rotate } from "../crop.ts";
import { toJpeg } from "../image.ts";
import { Cropper } from "./Cropper.tsx";

// source, turns, crop: đủ để vẽ lại từ ảnh gốc. blob: ảnh sẽ gửi đi.
type Photo = { source: Blob; turns: number; crop: Rect; blob: Blob; url: string };

export function Capture() {
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [uncropped, setUncropped] = useState(""); // có giá trị: đang ở bước cắt ảnh
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  useEffect(() => () => { if (uncropped) URL.revokeObjectURL(uncropped); }, [uncropped]);

  async function load(source: Blob, turns = 0, crop = FULL) {
    setBusy(true);
    setError("");
    try {
      const blob = await toJpeg(source, turns, crop);
      setPhoto({ source, turns, crop, blob, url: URL.createObjectURL(blob) });
    } catch {
      setError("Không mở được ảnh này. Hãy chọn ảnh JPEG, PNG hoặc chụp lại.");
    } finally {
      setBusy(false);
    }
  }

  async function startCrop({ source, turns }: Photo) {
    setBusy(true);
    try {
      setUncropped(URL.createObjectURL(await toJpeg(source, turns)));
    } catch {
      setError("Không mở được ảnh để cắt. Hãy chọn lại ảnh.");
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

  if (photo && uncropped) {
    return (
      <>
        <h1>Cắt ảnh</h1>
        <Cropper
          url={uncropped}
          initial={photo.crop}
          onCancel={() => setUncropped("")}
          onDone={(crop) => {
            setUncropped("");
            void load(photo.source, photo.turns, crop);
          }}
        />
      </>
    );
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
            <button disabled={busy} onClick={() => startCrop(photo)}>Cắt</button>
            <button disabled={busy} onClick={() => load(photo.source, (photo.turns + 1) % 4, rotate(photo.crop))}>Xoay</button>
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
