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

export class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

export const LOGGED_OUT = "logged-out"; // App nghe sự kiện này để hiện màn hình đăng nhập

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init);
  if (res.status === 401) window.dispatchEvent(new Event(LOGGED_OUT));
  if (!res.ok) throw new HttpError(res.status);
  return res.json() as Promise<T>;
}

export const checkSession = () => request<unknown>("/session");
export const logout = () => request<unknown>("/logout", { method: "POST" });
export const login = (password: string) =>
  request<unknown>("/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });

export const imageUrl = (id: string) => `/api/submissions/${id}/image`;
export const getSubmission = (id: string, signal: AbortSignal) => request<Submission>(`/submissions/${id}`, { signal });
export const listSubmissions = (signal: AbortSignal) => request<{ items: HistoryItem[] }>("/submissions", { signal });

export const listMessages = (id: string, signal: AbortSignal) =>
  request<{ items: Message[] }>(`/submissions/${id}/messages`, { signal });

export const askQuestion = (id: string, question: string) =>
  request<{ id: string }>(`/submissions/${id}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question }),
  });

export function createSubmission(image: Blob, note: string): Promise<{ id: string }> {
  const form = new FormData();
  if (note.trim()) form.append("note", note.trim()); // phải đứng trước ảnh để API đọc được
  form.append("image", image, "bai-lam.jpg");
  return request("/submissions", { method: "POST", body: form });
}
