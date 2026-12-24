import { type FormEvent, useEffect, useRef, useState } from "react";
import { answerPractice, listPractice, type PracticeItem } from "../api.ts";
import { type Exercise, isCorrect, toExercise } from "../practice.ts";

const formatDue = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

type Batch = { items: PracticeItem[]; total: number; nextDueAt: string | null };

export function Practice() {
  const [batch, setBatch] = useState<Batch | null>(null);
  const [done, setDone] = useState(0); // số câu đã làm trong lượt tải này
  const [error, setError] = useState(false);
  const [round, setRound] = useState(0); // tăng lên để tải lượt mới

  useEffect(() => {
    const ctrl = new AbortController();
    setError(false);
    setBatch(null);
    setDone(0);
    listPractice(ctrl.signal)
      .then(setBatch)
      .catch(() => { if (!ctrl.signal.aborted) setError(true); });
    return () => ctrl.abort();
  }, [round]);

  const reload = () => setRound((n) => n + 1);

  if (error) {
    return (
      <>
        <h1>Luyện tập</h1>
        <div className="error" role="alert">
          <p>Không tải được câu luyện tập. Phần này cần kết nối tới máy chủ.</p>
          <button onClick={reload}>Tải lại</button>
        </div>
      </>
    );
  }
  if (!batch) return <><h1>Luyện tập</h1><p className="muted">Đang tải…</p></>;

  const item = batch.items[done];
  if (!item) {
    return (
      <>
        <h1>Hết câu cần luyện</h1>
        {batch.nextDueAt ? (
          <p>Câu tiếp theo tới hạn vào {formatDue.format(new Date(batch.nextDueAt))}.</p>
        ) : (
          <p>Các câu sai trong bài đã chữa sẽ xuất hiện ở đây. <a href="#/">Chụp một bài</a></p>
        )}
        <button onClick={reload}>Kiểm tra lại</button>
      </>
    );
  }

  return (
    <>
      <h1>Luyện tập</h1>
      <p className="muted">Còn {batch.total - done} câu</p>
      <Question
        key={`${item.submissionId}/${item.mistakeIndex}`}
        item={item}
        onNext={() => (done + 1 < batch.items.length ? setDone(done + 1) : reload())}
      />
    </>
  );
}

function Question({ item, onNext }: { item: PracticeItem; onNext: () => void }) {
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
    setChecked(isCorrect(answer, exercise.right));
  }

  async function save(correct: boolean) {
    setSaving(true);
    setError(false);
    try {
      await answerPractice(item, correct);
      onNext();
    } catch {
      setError(true);
      setSaving(false);
    }
  }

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
        <button className="primary">Kiểm tra</button>
        <button type="button" onClick={() => { setAnswer(""); setChecked(false); }}>Xem đáp án</button>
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
      {error && <p className="error" role="alert">Chưa lưu được kết quả. Kiểm tra kết nối rồi bấm lại.</p>}
      <button className="primary" disabled={saving} onClick={() => save(checked)}>Câu tiếp theo</button>
      {!checked && answer.trim() && !isCorrect(answer, exercise.wrong) && (
        <button disabled={saving} onClick={() => save(true)}>Câu của mình cũng đúng</button>
      )}
    </div>
  );
}
