import type { Mistake } from "./api.ts";
import { wrongSentences } from "./markup.ts";

export interface Exercise {
  wrong: string; // câu còn đúng một lỗi, để người dùng sửa
  right: string;
}

// Bỏ số thứ tự đầu câu, và khoảng trắng thừa còn lại sau khi xoá một từ.
const tidy = (s: string) => s.replace(/^\s*\d+[.)]\s+/, "").replace(/\s+/g, " ").replace(/ ([,.!?;:])/g, "$1").trim();

// Câu có nhiều lỗi thì các lỗi khác được sửa sẵn, để mỗi lần chỉ luyện một lỗi.
export function toExercise(text: string, mistakes: Mistake[], index: number): Exercise {
  const { original, corrected } = mistakes[index];
  const sentence = wrongSentences(text, mistakes).find((s) => s.some((segment) => segment.mistake === index));
  if (!sentence) return { wrong: original.trim(), right: corrected.trim() }; // AI trích không khớp với bài
  const build = (fixed: boolean) =>
    tidy(
      sentence
        .map((s) => (s.mistake === undefined || (s.mistake === index && !fixed) ? s.text : mistakes[s.mistake].corrected))
        .join(""),
    );
  return { wrong: build(false), right: build(true) };
}

// Bàn phím iPhone tự đổi dấu nháy, và thừa khoảng trắng thì không tính là sai.
const normalize = (s: string) => tidy(s.normalize("NFC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"'));

export const isCorrect = (answer: string, right: string) => normalize(answer) === normalize(right);
