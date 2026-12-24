-- Luyện tập câu sai. Mỗi lỗi trong bài đã chữa là một câu; chưa có dòng ở đây nghĩa là chưa luyện lần nào.
CREATE TABLE practice (
    submission_id UUID        NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
    mistake_index INT         NOT NULL CHECK (mistake_index >= 0), -- vị trí trong corrections.result->'mistakes'
    streak        INT         NOT NULL, -- số lần đúng liên tiếp, quyết định bao lâu sau thì gặp lại
    due_at        TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (submission_id, mistake_index)
);

CREATE INDEX practice_due_idx ON practice (due_at);

-- Lịch sử phân trang theo thứ tự này.
CREATE INDEX submissions_created_idx ON submissions (created_at DESC, id DESC);

-- Khoá VAPID để gửi thông báo đẩy. Worker tự tạo một lần; đổi khoá thì mọi thiết bị phải bật lại thông báo.
CREATE TABLE push_keys (
    only_row    BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_row),
    public_key  TEXT NOT NULL,
    private_key TEXT NOT NULL
);

-- Mỗi thiết bị bật thông báo là một dòng.
CREATE TABLE push_subscriptions (
    endpoint   TEXT PRIMARY KEY,
    p256dh     TEXT        NOT NULL,
    auth       TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
