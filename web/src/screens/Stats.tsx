import { useEffect, useState } from "react";
import { getStats, type Month, type TypeCount } from "../api.ts";
import { typeLabel } from "../mistakeTypes.ts";
import { toTrend } from "../stats.ts";

const formatRate = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

export function Stats() {
  const [stats, setStats] = useState<{ types: TypeCount[]; months: Month[] } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setError(false);
    getStats(ctrl.signal)
      .then(setStats)
      .catch(() => { if (!ctrl.signal.aborted) setError(true); });
    return () => ctrl.abort();
  }, [attempt]);

  if (error) {
    return (
      <>
        <h1>Lỗi hay gặp</h1>
        <div className="error" role="alert">
          <p>Không tải được thống kê. Phần này cần kết nối tới máy chủ.</p>
          <button onClick={() => setAttempt(attempt + 1)}>Tải lại</button>
        </div>
      </>
    );
  }
  if (!stats) return <><h1>Lỗi hay gặp</h1><p className="muted">Đang tải…</p></>;

  return (
    <>
      <h1>Lỗi hay gặp</h1>
      {stats.types.length === 0 ? (
        <p>Chưa có lỗi nào để thống kê. <a href="#/">Chụp một bài</a></p>
      ) : (
        <Types types={stats.types} />
      )}
      <Trend months={stats.months} />
    </>
  );
}

function Types({ types }: { types: TypeCount[] }) {
  const max = types[0].count; // API đã xếp từ nhiều tới ít
  return (
    <>
      <p className="muted">Tính trên mọi bài đã chữa. Bấm vào một loại để luyện riêng loại đó.</p>
      <ul className="bars">
        {types.map((t) => (
          <li key={t.type}>
            <a href={`#/luyen-tap/${t.type}`}>
              <span className="bar-label"><span>{typeLabel(t.type)}</span><span>{t.count} lỗi</span></span>
              <span className="bar" style={{ width: `${(t.count / max) * 100}%` }} />
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

function Trend({ months }: { months: Month[] }) {
  const points = toTrend(months);
  if (points.length === 0) return null;
  const max = Math.max(...points.map((p) => p.rate ?? 0));
  return (
    <section>
      <h2>Số lỗi trên 100 từ</h2>
      {points.length === 1 ? (
        <p>Tháng này: {formatRate.format(points[0].rate ?? 0)} lỗi. Từ tháng sau, bạn sẽ thấy ở đây số lỗi tăng hay giảm.</p>
      ) : (
        <>
          <p className="muted">Theo từng tháng. Cột càng thấp càng ít lỗi.</p>
          <ol className="columns">
            {points.map((p) => (
              <li key={p.month}>
                <span className="column-value">{p.rate === null ? "–" : formatRate.format(p.rate)}</span>
                <span className="column" style={{ height: `${max > 0 ? ((p.rate ?? 0) / max) * 8 : 0}rem` }} />
                <span className="column-label">{p.month}{p.rate === null && <span className="sr-only">, không có bài</span>}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
