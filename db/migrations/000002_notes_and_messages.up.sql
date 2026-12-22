-- Yêu cầu thêm (không bắt buộc) mà người dùng gửi kèm ảnh.
ALTER TABLE submissions ADD COLUMN note TEXT;

-- Hỏi tiếp về một bài đã chữa. Mỗi dòng là một lượt: câu hỏi và câu trả lời.
CREATE TABLE messages (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    submission_id UUID        NOT NULL REFERENCES submissions (id) ON DELETE CASCADE,
    question      TEXT        NOT NULL,
    answer        TEXT,
    on_topic      BOOLEAN, -- false: câu hỏi không liên quan tiếng Anh, đã từ chối
    status        TEXT        NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'processing', 'done', 'failed')),
    error         TEXT,
    model         TEXT,
    input_tokens  INT         NOT NULL DEFAULT 0,
    output_tokens INT         NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX messages_submission_idx ON messages (submission_id, created_at);

-- Mỗi bài chỉ có một câu hỏi đang chờ trả lời, để thứ tự hội thoại không bị lẫn.
CREATE UNIQUE INDEX messages_one_open_idx ON messages (submission_id) WHERE status IN ('pending', 'processing');
