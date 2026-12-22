import { type FormEvent, useEffect, useState } from "react";
import { askQuestion, listMessages, MAX_TEXT, type Message } from "../api.ts";

const POLL_MS = 1500;
const isOpen = (m: Message) => m.status === "pending" || m.status === "processing";

export function Chat({ id }: { id: string }) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [round, setRound] = useState(0); // tăng lên để tải lại sau khi gửi câu hỏi

  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number | undefined;
    async function poll() {
      let again = true;
      try {
        const { items } = await listMessages(id, ctrl.signal);
        setMessages(items);
        again = items.some(isOpen);
      } catch {
        // Mất mạng tạm thời: thử lại ở lượt sau.
      }
      if (again && !ctrl.signal.aborted) timer = window.setTimeout(poll, POLL_MS);
    }
    void poll();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [id, round]);

  const waiting = messages?.some(isOpen) ?? false;

  async function send(e: FormEvent) {
    e.preventDefault();
    const text = question.trim();
    if (!text) return;
    setSending(true);
    setError("");
    try {
      const { id: messageId } = await askQuestion(id, text);
      setMessages((old) => [...(old ?? []), { id: messageId, question: text, answer: null, onTopic: null, status: "pending" }]);
      setQuestion("");
      setRound((n) => n + 1);
    } catch {
      setError("Chưa gửi được câu hỏi. Kiểm tra kết nối tới máy chủ rồi gửi lại.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section>
      <h2>Hỏi thêm về bài này</h2>
      <div className="chat" aria-live="polite">
        {messages?.map((m) => (
          <div key={m.id} className="turn">
            <p className="question">{m.question}</p>
            {m.status === "done" ? (
              <p className={m.onTopic ? "answer" : "answer refused"}>{m.answer}</p>
            ) : m.status === "failed" ? (
              <p className="answer error">Không trả lời được câu này. Hãy hỏi lại.</p>
            ) : (
              <p className="answer muted">Đang trả lời…</p>
            )}
          </div>
        ))}
      </div>
      <form className="ask" onSubmit={send}>
        <label htmlFor="question">Câu hỏi của bạn (chỉ về tiếng Anh)</label>
        <textarea
          id="question"
          rows={2}
          maxLength={MAX_TEXT}
          placeholder="Ví dụ: Cho mình thêm 3 câu dùng cấu trúc này"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={sending || waiting || !question.trim()}>Gửi câu hỏi</button>
      </form>
    </section>
  );
}
