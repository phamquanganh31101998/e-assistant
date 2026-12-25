import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  answerPractice,
  listPractice,
  type PracticeBatch,
  type PracticeItem,
  restorePractice,
  skipPractice,
  type TypeCount,
} from "../api.ts";
import { TYPE_LABELS, typeLabel } from "../mistakeTypes.ts";
import { type Exercise, isCorrect, toExercise } from "../practice.ts";

const formatDue = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

// Câu vừa bỏ, để hoàn tác khi lỡ tay. at: vị trí của câu trong lượt tải `batch`.
type JustSkipped = { item: PracticeItem; batch: PracticeBatch; at: number };

export function Practice({ type }: { type: string | null }) {
  const [batch, setBatch] = useState<PracticeBatch | null>(null);
  const [done, setDone] = useState(0); // số câu đã làm trong lượt tải này
  const [error, setError] = useState(false);
  const [round, setRound] = useState(0); // tăng lên để tải lượt mới
  const [skipped, setSkipped] = useState<JustSkipped | null>(null);

  useEffect(() => setSkipped(null), [type]);

  useEffect(() => {
    const ctrl = new AbortController();
    setError(false);
    setBatch(null);
    setDone(0);
    listPractice(type, ctrl.signal)
      .then(setBatch)
      .catch(() => { if (!ctrl.signal.aborted) setError(true); });
    return () => ctrl.abort();
  }, [round, type]);

  const reload = () => setRound((n) => n + 1);

  function next(justSkipped: boolean) {
    setSkipped(justSkipped ? { item: batch!.items[done], batch: batch!, at: done } : null);
    if (done + 1 < batch!.items.length) setDone(done + 1);
    else reload();
  }

  function undone() {
    if (skipped!.batch === batch) setDone(skipped!.at);
    else reload();
    setSkipped(null);
  }

  const item = batch?.items[done];
  // Trừ các câu đã làm trong lượt này, để khớp với "Còn … câu".
  const finished = batch?.items.slice(0, done).map((i) => i.mistakes[i.mistakeIndex].type) ?? [];
  const types = batch?.types.map((t) => ({ ...t, count: t.count - finished.filter((f) => f === t.type).length })) ?? null;
  return (
    <>
      <h1>Luyện tập</h1>
      <TypeFilter type={type} types={types} />
      {skipped && <Undo key={`${skipped.item.submissionId}/${skipped.item.mistakeIndex}`} item={skipped.item} onDone={undone} />}
      {error ? (
        <div className="error" role="alert">
          <p>Không tải được câu luyện tập. Phần này cần kết nối tới máy chủ.</p>
          <button onClick={reload}>Tải lại</button>
        </div>
      ) : !batch ? (
        <p className="muted">Đang tải…</p>
      ) : item ? (
        <>
          <p className="muted">Còn {batch.total - done} câu</p>
          <Question key={`${item.submissionId}/${item.mistakeIndex}`} item={item} onNext={next} />
        </>
      ) : (
        <Finished type={type} batch={batch} onReload={reload} />
      )}
      <p className="muted"><a href="#/cau-da-bo">Xem các câu đã bỏ</a></p>
    </>
  );
}

function TypeFilter({ type, types }: { type: string | null; types: TypeCount[] | null }) {
  const count = (t: string) => types?.find((x) => x.type === t)?.count ?? 0;
  const label = (name: string, n: number) => (types ? `${name} (${n})` : name);
  const known = Object.keys(TYPE_LABELS);
  const options = type && !known.includes(type) ? [...known, type] : known;
  return (
    <div className="ask">
      <label htmlFor="type">Loại lỗi</label>
      <select id="type" value={type ?? ""} onChange={(e) => { location.hash = `#/luyen-tap${e.target.value && `/${e.target.value}`}`; }}>
        <option value="">{label("Tất cả", types?.reduce((sum, t) => sum + t.count, 0) ?? 0)}</option>
        {options.map((t) => <option key={t} value={t}>{label(typeLabel(t), count(t))}</option>)}
      </select>
    </div>
  );
}

function Finished({ type, batch, onReload }: { type: string | null; batch: PracticeBatch; onReload: () => void }) {
  return (
    <>
      <h2>{type ? `Hết câu cần luyện loại ${typeLabel(type)}` : "Hết câu cần luyện"}</h2>
      {batch.nextDueAt ? (
        <p>Câu tiếp theo tới hạn vào {formatDue.format(new Date(batch.nextDueAt))}.</p>
      ) : !type && (
        <p>Các câu sai trong bài đã chữa sẽ xuất hiện ở đây. <a href="#/">Chụp một bài</a></p>
      )}
      {type && batch.types.length > 0 && <p>Các loại lỗi khác vẫn còn câu. <a href="#/luyen-tap">Luyện tất cả</a></p>}
      <button onClick={onReload}>Kiểm tra lại</button>
    </>
  );
}

function Undo({ item, onDone }: { item: PracticeItem; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function undo() {
    setBusy(true);
    setError(false);
    try {
      await restorePractice(item);
      onDone();
    } catch {
      setError(true);
      setBusy(false);
    }
  }

  return (
    <div className="notice undo" role="status">
      <p>{error ? "Chưa hoàn tác được. Kiểm tra kết nối rồi bấm lại." : "Đã bỏ câu vừa rồi khỏi luyện tập."}</p>
      <button disabled={busy} onClick={undo}>Hoàn tác</button>
    </div>
  );
}

function Question({ item, onNext }: { item: PracticeItem; onNext: (skipped: boolean) => void }) {
  const mistake = item.mistakes[item.mistakeIndex];
  const [exercise] = useState<Exercise>(() => toExercise(item.originalText, item.mistakes, item.mistakeIndex));
  const [answer, setAnswer] = useState(exercise.wrong); // điền sẵn câu sai, chỉ cần sửa chỗ sai
  const [checked, setChecked] = useState<boolean | null>(null); // null: chưa kiểm tra
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const verdict = useRef<HTMLHeadingElement>(null);

  useEffect(() => { if (checked !== null) verdict.current?.focus(); }, [checked]);

  function check(e: FormEvent) {
    e.preventDefault();
    setError(false);
    setChecked(isCorrect(answer, exercise.right));
  }

  async function save(send: () => Promise<unknown>, skipped = false) {
    setSaving(true);
    setError(false);
    try {
      await send();
      onNext(skipped);
    } catch {
      setError(true);
      setSaving(false);
    }
  }

  const failed = error && <p className="error" role="alert">Chưa lưu được. Kiểm tra kết nối rồi bấm lại.</p>;
  // AI có thể trích nhầm đoạn không phải lỗi; bấm nút này thì câu không xuất hiện lại nữa, trừ khi được hoàn tác.
  const skip = (
    <button type="button" disabled={saving} onClick={() => save(() => skipPractice(item), true)}>Đây không phải là bài tập</button>
  );

  if (checked === null) {
    return (
      <form className="ask" onSubmit={check}>
        <label htmlFor="answer">Câu này có một lỗi. Sửa lại cho đúng.</label>
        <p className="paper practice-sentence" lang="en">{exercise.wrong}</p>
        <textarea
          id="answer"
          lang="en"
          rows={3}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
        />
        {failed}
        <button className="primary" disabled={saving}>Kiểm tra</button>
        <button type="button" disabled={saving} onClick={() => { setAnswer(""); setError(false); setChecked(false); }}>Xem đáp án</button>
        {skip}
      </form>
    );
  }

  return (
    <div className="ask">
      <h2 ref={verdict} tabIndex={-1} className={checked ? "verdict" : "verdict red"}>{checked ? "Đúng" : "Chưa đúng"}</h2>
      {!checked && answer.trim() && <p>Câu của bạn: <span lang="en">{answer}</span></p>}
      <p className="paper practice-sentence" lang="en">{exercise.right || "(bỏ đi)"}</p>
      <p className="fix" lang="en"><del>{mistake.original}</del> <ins>{mistake.corrected || "(bỏ đi)"}</ins></p>
      <p>{mistake.explanation}</p>
      <p><a href={`#/bai/${item.submissionId}`}>Xem bài gốc</a></p>
      {failed}
      <button className="primary" disabled={saving} onClick={() => save(() => answerPractice(item, checked))}>Câu tiếp theo</button>
      {!checked && answer.trim() && !isCorrect(answer, exercise.wrong) && (
        <button disabled={saving} onClick={() => save(() => answerPractice(item, true))}>Câu của mình cũng đúng</button>
      )}
      {skip}
    </div>
  );
}
