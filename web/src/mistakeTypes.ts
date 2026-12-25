// Khớp với danh sách loại lỗi trong worker/internal/ai/ai.go
export const TYPE_LABELS: Record<string, string> = {
  grammar: "Ngữ pháp",
  vocabulary: "Từ vựng",
  spelling: "Chính tả",
  punctuation: "Dấu câu",
  word_order: "Trật tự từ",
  style: "Diễn đạt",
};

export const typeLabel = (type: string) => TYPE_LABELS[type] ?? type;
