import type { Mistake } from "./api.ts";

export type Segment = { text: string; mistake?: number };

const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

// Mẫu tìm đoạn AI trích trong bài. AI hay bỏ số chỗ trống ("reason (5) of" thành "reason of"),
// đổi khoảng trắng hoặc kiểu dấu nháy, nên cho phép khác nhau ở những chỗ đó.
function looseSource(needle: string): string {
  return needle
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['‘’]/g, "['‘’]").replace(/["“”]/g, '["“”]'))
    .join("\\s+(?:\\(\\d+\\)\\s*)?");
}

// Tìm `needle` đứng thành từ riêng, để lỗi "is" không khớp vào giữa chữ "this".
function findWhole(text: string, needle: string, from: number): { start: number; end: number } | null {
  const pattern = new RegExp(looseSource(needle), "g");
  pattern.lastIndex = from;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const start = match.index;
    const end = start + match[0].length;
    const cutsStart = isWordChar(text[start]) && isWordChar(text[start - 1]);
    const cutsEnd = isWordChar(text[end - 1]) && isWordChar(text[end]);
    if (!cutsStart && !cutsEnd) return { start, end };
    pattern.lastIndex = start + 1;
  }
  return null;
}

// Chia bài gốc thành các đoạn, đoạn nào sai thì gắn chỉ số lỗi. Lỗi không tìm thấy
// trong bài (AI trích không khớp) được bỏ qua ở đây, và vẫn có trong danh sách giải thích.
export function markUp(text: string, mistakes: Mistake[]): Segment[] {
  const found: { start: number; end: number; mistake: number }[] = [];
  let cursor = 0;
  mistakes.forEach((m, mistake) => {
    if (!m.original.trim()) return;
    const free = (from: number) => {
      for (let hit = findWhole(text, m.original, from); hit; hit = findWhole(text, m.original, hit.start + 1)) {
        const { start, end } = hit;
        if (found.every((f) => end <= f.start || start >= f.end)) return hit;
      }
      return null;
    };
    // AI thường liệt kê theo thứ tự trong bài, nên tìm tiếp từ lỗi trước rồi mới tìm lại từ đầu.
    const hit = free(cursor) ?? free(0);
    if (!hit) return;
    cursor = hit.end;
    found.push({ ...hit, mistake });
  });

  found.sort((a, b) => a.start - b.start);
  const segments: Segment[] = [];
  let pos = 0;
  for (const f of found) {
    if (f.start > pos) segments.push({ text: text.slice(pos, f.start) });
    segments.push({ text: text.slice(f.start, f.end), mistake: f.mistake });
    pos = f.end;
  }
  if (pos < text.length) segments.push({ text: text.slice(pos) });
  return segments;
}

// Vị trí bắt đầu của từng câu: sau dấu xuống dòng, hoặc sau . ! ? có khoảng trắng.
// Dấu chấm của số thứ tự ("13. Unfortunately…") không tính là hết câu.
function sentenceStarts(text: string): number[] {
  const starts: number[] = [];
  let last = 0;
  for (const match of text.matchAll(/\n\s*|[.!?]["')’”]*\s+/g)) {
    if (match[0][0] === "." && /^\s*(\d+|[IVXLC]+|[a-z])$/.test(text.slice(last, match.index))) continue;
    last = match.index + match[0].length;
    starts.push(last);
  }
  return starts;
}

// Chỉ giữ những câu có lỗi. Mỗi phần tử là một câu, đã đánh dấu chỗ sai.
export function wrongSentences(text: string, mistakes: Mistake[]): Segment[][] {
  const starts = sentenceStarts(text);
  const sentences: Segment[][] = [[]];
  let pos = 0;
  for (const segment of markUp(text, mistakes)) {
    if (starts.includes(pos)) sentences.push([]);
    const end = pos + segment.text.length;
    // Lỗi vắt qua hai câu thì giữ hai câu đó liền nhau, nên chỉ cắt trong đoạn không có lỗi.
    const cuts = segment.mistake === undefined ? starts.filter((s) => s > pos && s < end) : [];
    let from = pos;
    for (const cut of cuts) {
      sentences.at(-1)!.push({ text: text.slice(from, cut) });
      sentences.push([]);
      from = cut;
    }
    sentences.at(-1)!.push({ ...segment, text: text.slice(from, end) });
    pos = end;
  }
  return sentences.filter((s) => s.some((segment) => segment.mistake !== undefined));
}
