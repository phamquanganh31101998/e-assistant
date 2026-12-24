import assert from "node:assert/strict";
import { test } from "node:test";
import { isCorrect, toExercise } from "./practice.ts";

const mistake = (original: string, corrected: string) => ({ original, corrected, type: "grammar", explanation: "" });
const TEXT = "1. She likes music.\n2. Yesterday I go to school and meet my friend. We were happy.";
const TWO = [mistake("I go", "I went"), mistake("meet", "met")];

test("mỗi câu chỉ còn một lỗi, lỗi khác được sửa sẵn, bỏ số thứ tự", () => {
  assert.deepEqual(toExercise(TEXT, TWO, 0), {
    wrong: "Yesterday I go to school and met my friend.",
    right: "Yesterday I went to school and met my friend.",
  });
  assert.equal(toExercise(TEXT, TWO, 1).wrong, "Yesterday I went to school and meet my friend.");
});

test("lỗi thừa từ: xoá từ mà không để lại khoảng trắng thừa", () => {
  assert.deepEqual(toExercise("I went to home to.", [mistake("to home", "home")], 0).right, "I went home to.");
  assert.equal(toExercise("I am agree very.", [mistake("very", "")], 0).right, "I am agree.");
});

test("lỗi không tìm thấy trong bài thì luyện đúng đoạn AI trích", () => {
  assert.deepEqual(toExercise(TEXT, [mistake("banana is", "bananas are")], 0), { wrong: "banana is", right: "bananas are" });
});

test("so đáp án: bỏ qua dấu nháy và khoảng trắng, không bỏ qua chữ hoa hay dấu câu", () => {
  assert.ok(isCorrect("  It’s  fine. ", "It's fine."));
  assert.ok(!isCorrect("it's fine.", "It's fine."));
  assert.ok(!isCorrect("It's fine", "It's fine."));
});
