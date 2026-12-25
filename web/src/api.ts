export const MAX_TEXT = 1000; // khớp với giới hạn ở API

export type Status = "pending" | "processing" | "done" | "failed";

export interface Mistake {
  original: string;
  corrected: string;
  type: string;
  explanation: string;
}

export interface Submission {
  id: string;
  status: Status;
  error: string | null;
  note: string | null;
  createdAt: string;
  result: {
    original_text: string;
    mistakes: Mistake[];
    lessons: { title: string; rule: string; examples: string[] }[];
    // Bài chữa trước khi có tính năng yêu cầu thêm thì không có hai trường này.
    note_on_topic?: boolean;
    note_reply?: string;
  } | null;
}

export interface Message {
  id: string;
  question: string;
  answer: string | null;
  onTopic: boolean | null; // false: bị từ chối vì không liên quan tiếng Anh
  status: Status;
}

export interface HistoryItem {
  id: string;
  status: Status;
  createdAt: string;
  excerpt: string | null;
  mistakeCount: number | null;
}

export interface PracticeItem {
  submissionId: string;
  mistakeIndex: number;
  originalText: string;
  mistakes: Mistake[];
}

export interface TypeCount {
  type: string;
  count: number;
}

export interface PracticeBatch {
  items: PracticeItem[];
  total: number;
  types: TypeCount[]; // số câu tới hạn của từng loại lỗi, không phụ thuộc bộ lọc
  nextDueAt: string | null;
}

export interface Month {
  month: string; // YYYY-MM
  words: number;
  mistakes: number;
}

export class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

export const LOGGED_OUT = "logged-out"; // App nghe sự kiện này để hiện màn hình đăng nhập
export const SAVED_COPY = "saved-copy"; // detail: true khi đang xem bản lưu trên máy vì mất kết nối

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init);
  window.dispatchEvent(new CustomEvent(SAVED_COPY, { detail: res.headers.has("X-Saved-Copy") }));
  if (res.status === 401) window.dispatchEvent(new Event(LOGGED_OUT));
  if (!res.ok) throw new HttpError(res.status);
  return res.json() as Promise<T>;
}

// Có giới hạn thời gian vì app chờ kết quả này rồi mới hiện: server treo thì vẫn vào xem được bản đã lưu.
export const checkSession = () => request<unknown>("/session", { signal: AbortSignal.timeout(4000) });
export const logout = () => request<unknown>("/logout", { method: "POST" });

const withBody = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const login = (password: string) => request<unknown>("/login", withBody("POST", { password }));

export const imageUrl = (id: string) => `/api/submissions/${id}/image`;
export const getSubmission = (id: string, signal: AbortSignal) => request<Submission>(`/submissions/${id}`, { signal });
export const listSubmissions = (signal?: AbortSignal, before?: string) =>
  request<{ items: HistoryItem[]; hasMore: boolean }>(`/submissions${before ? `?before=${before}` : ""}`, { signal });
export const deleteSubmission = (id: string) => request<unknown>(`/submissions/${id}`, { method: "DELETE" });

const practicePath = (item: PracticeItem) => `/practice/${item.submissionId}/${item.mistakeIndex}`;
export const listPractice = (type: string | null, signal: AbortSignal) =>
  request<PracticeBatch>(`/practice${type ? `?type=${type}` : ""}`, { signal });
export const answerPractice = (item: PracticeItem, correct: boolean) =>
  request<unknown>(practicePath(item), withBody("POST", { correct }));
export const skipPractice = (item: PracticeItem) => request<unknown>(practicePath(item), { method: "DELETE" });
export const listSkipped = (signal: AbortSignal) => request<{ items: PracticeItem[] }>("/practice/skipped", { signal });
export const restorePractice = (item: PracticeItem) =>
  request<unknown>(`${practicePath(item)}/restore`, { method: "POST" }).catch((err: unknown) => {
    if (!(err instanceof HttpError && err.status === 404)) throw err; // đã hoàn tác từ trước
  });

export const getStats = (signal: AbortSignal) => request<{ types: TypeCount[]; months: Month[] }>("/stats", { signal });

export const pushKey = () => request<{ key: string }>("/push/key");
export const savePushSubscription = (s: PushSubscription) => request<unknown>("/push/subscriptions", withBody("POST", s));
export const deletePushSubscription = (endpoint: string) =>
  request<unknown>("/push/subscriptions", withBody("DELETE", { endpoint }));

export const listMessages = (id: string, signal: AbortSignal) =>
  request<{ items: Message[] }>(`/submissions/${id}/messages`, { signal });

export const askQuestion = (id: string, question: string) =>
  request<{ id: string }>(`/submissions/${id}/messages`, withBody("POST", { question }));

export function createSubmission(image: Blob, note: string): Promise<{ id: string }> {
  const form = new FormData();
  if (note.trim()) form.append("note", note.trim()); // phải đứng trước ảnh để API đọc được
  form.append("image", image, "bai-lam.jpg");
  return request("/submissions", { method: "POST", body: form });
}
