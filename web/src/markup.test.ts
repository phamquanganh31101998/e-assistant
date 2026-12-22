import assert from "node:assert/strict";
import { test } from "node:test";
import { markUp, wrongSentences } from "./markup.ts";

const mistake = (original: string) => ({ original, corrected: "x", type: "grammar", explanation: "" });
const marked = (text: string, ...originals: string[]) =>
  markUp(text, originals.map(mistake)).map((s) => (s.mistake === undefined ? s.text : `[${s.mistake}:${s.text}]`)).join("");

test("đánh dấu lỗi đúng chỗ và giữ nguyên phần còn lại", () => {
  assert.equal(marked("Yesterday I go home.", "I go"), "Yesterday [0:I go] home.");
});

test("không khớp vào giữa một từ khác", () => {
  assert.equal(marked("this is nice", "is"), "this [0:is] nice");
});

test("lỗi lặp lại được gắn vào từng lần xuất hiện", () => {
  assert.equal(marked("I go and I go", "go", "go"), "I [0:go] and I [1:go]");
});

test("lỗi liệt kê sai thứ tự vẫn được tìm thấy", () => {
  assert.equal(marked("a cat eat fish", "eat", "a cat"), "[1:a cat] [0:eat] fish");
});

test("bỏ qua lỗi rỗng, không có trong bài, hoặc chồng lên lỗi khác", () => {
  assert.equal(marked("We was happy", "We was", "was", "", "banana"), "[0:We was] happy");
});

const wrong = (text: string, ...originals: string[]) =>
  wrongSentences(text, originals.map(mistake)).map((s) => s.map((x) => x.text).join("").trim());

test("chỉ giữ câu có lỗi, bỏ câu đúng", () => {
  const text = "12. The accident caused some damage.\n13. There was difficulty in the plan.\n14. We need more houses.";
  assert.deepEqual(wrong(text, "difficulty in"), ["13. There was difficulty in the plan."]);
});

test("tách câu trong cùng một đoạn văn", () => {
  const text = "But this is the reason (5) of our success. We are proud! There is no substitute (7) of quality. Bye.";
  assert.deepEqual(wrong(text, "reason (5) of", "substitute (7) of"), [
    "But this is the reason (5) of our success.",
    "There is no substitute (7) of quality.",
  ]);
});

test("hai lỗi trong một câu chỉ hiện câu đó một lần; lỗi ở đầu câu và lỗi vắt qua hai câu", () => {
  assert.deepEqual(wrong("We was here and he go. Fine.", "We was", "he go"), ["We was here and he go."]);
  assert.deepEqual(wrong("Good. We was here.", "We was"), ["We was here."]);
  assert.deepEqual(wrong("I left. because rain. Fine.", "left. because"), ["I left. because rain."]);
});

test("không có lỗi thì không hiện câu nào", () => {
  assert.deepEqual(wrong("All good. Really."), []);
});

test("AI bỏ số chỗ trống, đổi dấu nháy hay khoảng trắng thì vẫn tìm thấy lỗi", () => {
  const text = "The reason (5) of Greenway’s success is this. There is no substitute (7) of quality.";
  assert.deepEqual(wrong(text, "reason of Greenway's success", "substitute  of quality"), [
    "The reason (5) of Greenway’s success is this.",
    "There is no substitute (7) of quality.",
  ]);
  assert.deepEqual(wrong("What (is) this? Ok.", "What (is) this?"), ["What (is) this?"]);
});
