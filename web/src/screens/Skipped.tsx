import { useEffect, useState } from "react";
import { listSkipped, type PracticeItem, restorePractice } from "../api.ts";
import { typeLabel } from "../mistakeTypes.ts";

export function Skipped() {
  const [items, setItems] = useState<PracticeItem[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setError(false);
    listSkipped(ctrl.signal)
      .then((r) => setItems(r.items))
      .catch(() => { if (!ctrl.signal.aborted) setError(true); });
    return () => ctrl.abort();
  }, [attempt]);

  return (
    <>
      <h1>Câu đã bỏ</h1>
      <p><a href="#/luyen-tap">Về Luyện tập</a></p>
      {error ? (
        <div className="error" role="alert">
          <p>Không tải được danh sách. Phần này cần kết nối tới máy chủ.</p>
          <button onClick={() => setAttempt(attempt + 1)}>Tải lại</button>
        </div>
      ) : items === null ? (
        <p className="muted">Đang tải…</p>
      ) : items.length === 0 ? (
        <p>Không có câu nào bị bỏ.</p>
      ) : (
        <ul className="skipped">
          {items.map((item) => (
            <Row
              key={`${item.submissionId}/${item.mistakeIndex}`}
              item={item}
              onRestored={() => setItems((old) => old!.filter((i) => i !== item))}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function Row({ item, onRestored }: { item: PracticeItem; onRestored: () => void }) {
  const mistake = item.mistakes[item.mistakeIndex];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function restore() {
    setBusy(true);
    setError(false);
    try {
      await restorePractice(item);
      onRestored();
    } catch {
      setError(true);
      setBusy(false);
    }
  }

  return (
    <li>
      <p className="fix" lang="en"><del>{mistake.original}</del> <ins>{mistake.corrected || "(bỏ đi)"}</ins></p>
      <p className="muted">{typeLabel(mistake.type)} · <a href={`#/bai/${item.submissionId}`}>Xem bài gốc</a></p>
      {error && <p className="error" role="alert">Chưa đưa lại được. Kiểm tra kết nối rồi bấm lại.</p>}
      <button disabled={busy} onClick={restore}>Đưa lại vào luyện tập</button>
    </li>
  );
}
