import { useEffect, useRef, useState } from "react";
import { deleteSubmission, getSubmission, HttpError, imageUrl, type Submission } from "../api.ts";
import { wrongSentences } from "../markup.ts";
import { forget } from "../offline.ts";
import { Chat } from "./Chat.tsx";
import { Notifications } from "./Notifications.tsx";

const POLL_MS = 2000;

const TYPE_LABELS: Record<string, string> = {
  grammar: "Ngữ pháp",
  vocabulary: "Từ vựng",
  spelling: "Chính tả",
  punctuation: "Dấu câu",
  word_order: "Trật tự từ",
  style: "Diễn đạt",
};

// Hỏi lại API cho tới khi bài được chữa xong. Mất mạng giữa chừng thì vẫn thử tiếp.
function useSubmission(id: string) {
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [offline, setOffline] = useState(false);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number | undefined;
    async function poll() {
      try {
        const s = await getSubmission(id, ctrl.signal);
        setSubmission(s);
        setOffline(false);
        if (s.status === "done" || s.status === "failed") return;
      } catch (err) {
        if (ctrl.signal.aborted) return;
        if (err instanceof HttpError && err.status === 404) return setMissing(true);
        setOffline(true);
      }
      if (!ctrl.signal.aborted) timer = window.setTimeout(poll, POLL_MS);
    }
    void poll();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [id]);

  return { submission, offline, missing };
}

export function Result({ id }: { id: string }) {
  const { submission, offline, missing } = useSubmission(id);
  const result = submission?.result;

  if (missing) return <><h1>Bài này đã bị xoá</h1><p><a href="#/lich-su">Về Lịch sử</a></p></>;

  if (submission?.status === "failed") {
    return (
      <>
        <h1>Chưa chữa được bài này</h1>
        <p>Dịch vụ AI không trả về kết quả. Hãy chụp lại và gửi lần nữa.</p>
        <details className="tech"><summary>Chi tiết lỗi</summary><p>{submission.error}</p></details>
        <Photo id={id} open />
        <Delete id={id} />
      </>
    );
  }

  if (!result) {
    return (
      <>
        <h1>Đang chữa bài</h1>
        <p role="status">
          {offline
            ? "Mất kết nối tới máy chủ. Đang thử lại…"
            : "Thường mất dưới một phút. Bạn có thể rời trang này, bài sẽ nằm trong Lịch sử."}
        </p>
        <Notifications onlyOffer />
        <Photo id={id} open />
        {submission && <Delete id={id} />}
      </>
    );
  }

  return <Corrected id={id} note={submission.note} result={result} />;
}

function Corrected({ id, note, result }: { id: string; note: string | null; result: NonNullable<Submission["result"]> }) {
  const { original_text, mistakes, lessons } = result;
  const sentences = wrongSentences(original_text, mistakes);
  const [active, setActive] = useState<number | null>(null);
  const items = useRef<(HTMLLIElement | null)[]>([]);

  function show(i: number) {
    setActive(i);
    items.current[i]?.scrollIntoView({ block: "center" }); // độ mượt do CSS scroll-behavior quyết định
    items.current[i]?.focus({ preventScroll: true });
  }

  return (
    <>
      <h1>{mistakes.length ? `Bài có ${mistakes.length} lỗi` : original_text.trim() ? "Bài không có lỗi" : "Không thấy chữ tiếng Anh"}</h1>
      {!original_text.trim() && <p>Hãy chụp lại gần hơn, đủ sáng và để chữ nằm trọn trong khung.</p>}
      <Photo id={id} open />

      {mistakes.length > 0 && <h2>Các câu sai</h2>}
      {sentences.length > 0 && (
        <div className="paper essay" lang="en">
          {sentences.map((sentence, n) => (
            <p key={n}>
              {sentence.map((s, i) => {
                const m = s.mistake;
                if (m === undefined) return <span key={i}>{s.text}</span>;
                return (
                  <a
                    key={i}
                    href={`#/bai/${id}`}
                    role="button"
                    onClick={(e) => { e.preventDefault(); show(m); }}
                  >
                    <del>{s.text}</del> <ins>{mistakes[m].corrected}</ins>
                  </a>
                );
              })}
            </p>
          ))}
        </div>
      )}

      {mistakes.length > 0 && (
        <ol className="mistakes">
          {mistakes.map((m, i) => (
            <li key={i} ref={(el) => { items.current[i] = el; }} tabIndex={-1} className={active === i ? "active" : ""}>
              <p className="fix" lang="en"><del>{m.original}</del> <ins>{m.corrected || "(bỏ đi)"}</ins></p>
              <p>{m.explanation}</p>
              <p className="muted">{TYPE_LABELS[m.type] ?? m.type}</p>
            </li>
          ))}
        </ol>
      )}

      {lessons.length > 0 && (
        <section>
          <h2>Bài học rút ra</h2>
          {lessons.map((l, i) => (
            <article key={i} className="lesson">
              <h3>{l.title}</h3>
              <p>{l.rule}</p>
              <ul lang="en">{l.examples.map((ex, j) => <li key={j}>{ex}</li>)}</ul>
            </article>
          ))}
        </section>
      )}

      {note && result.note_reply && (
        <section>
          <h2>Yêu cầu của bạn</h2>
          <div className="turn">
            <p className="question">{note}</p>
            <p className={result.note_on_topic ? "answer" : "answer refused"}>{result.note_reply}</p>
          </div>
        </section>
      )}

      <Chat id={id} />
      <Delete id={id} />
    </>
  );
}

function Delete({ id }: { id: string }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const confirm = useRef<HTMLDivElement>(null);

  // Nút nằm cuối trang nên phần xác nhận mở ra bị thanh điều hướng che.
  useEffect(() => { if (asking) confirm.current?.scrollIntoView({ block: "center" }); }, [asking]);

  async function remove() {
    setBusy(true);
    setError(false);
    try {
      await deleteSubmission(id).catch((err: unknown) => {
        if (!(err instanceof HttpError && err.status === 404)) throw err; // đã xoá từ trước
      });
      await forget(id).catch(() => {});
      location.replace("#/lich-su"); // bấm Quay lại không trở về bài đã xoá
    } catch {
      setError(true);
      setBusy(false);
    }
  }

  if (!asking) return <div><button onClick={() => setAsking(true)}>Xoá bài này</button></div>;
  return (
    <div className="ask" ref={confirm} role="group" aria-label="Xác nhận xoá bài">
      <p>Xoá hẳn bài này? Ảnh, phần chữa, các câu hỏi và phần luyện tập của bài sẽ mất, không lấy lại được.</p>
      {error && <p className="error" role="alert">Chưa xoá được. Kiểm tra kết nối rồi thử lại.</p>}
      <div className="row">
        <button autoFocus disabled={busy} onClick={() => setAsking(false)}>Giữ lại</button>
        <button className="danger" disabled={busy} onClick={remove}>{busy ? "Đang xoá…" : "Xoá bài"}</button>
      </div>
    </div>
  );
}

function Photo({ id, open }: { id: string; open: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <details className="original" open={open}>
      <summary>Ảnh bài làm</summary>
      {failed ? (
        <p className="muted">Không tải được ảnh. Ảnh chỉ xem được khi có mạng, hoặc khi đã mở bài này trước đó.</p>
      ) : (
        <img className="photo" src={imageUrl(id)} alt="Ảnh bài làm đã gửi" onError={() => setFailed(true)} />
      )}
    </details>
  );
}
