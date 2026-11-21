-- Migration 009: diagrams on quiz questions and options.
--
-- Depends on: migration_003_quizzes.sql (quiz_questions, quiz_options).
--
-- Image bytes live in their own table and are served from their own URL
-- (GET /api/quiz-images/:id), rather than being embedded in question rows.
-- Questions and options only hold a reference, so quiz JSON stays tiny,
-- browsers cache each image after the first load, and the same diagram
-- attached in two places is stored once (content_hash is UNIQUE).
--
-- Why not the server's disk: Render's free tier wipes its filesystem on
-- every deploy and spin-down, so uploaded files would vanish.
--
-- Deliberately raster-only (PNG / JPEG / WebP). SVG is excluded because
-- an SVG can carry scripts.

CREATE TABLE IF NOT EXISTS quiz_images (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_hash TEXT NOT NULL UNIQUE,            -- sha256 hex of the bytes
  mime_type    TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  byte_size    INTEGER NOT NULL CHECK (byte_size > 0),
  data         BYTEA NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Bumped every time the same bytes are uploaded again. Orphan cleanup
  -- keys off this, not created_at, so re-uploading an old image can't
  -- have it deleted out from under you before you save the quiz.
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ON DELETE SET NULL: removing an image row can never delete a question
-- or option, it just leaves them without a diagram.
ALTER TABLE quiz_questions
  ADD COLUMN IF NOT EXISTS image_id UUID REFERENCES quiz_images(id) ON DELETE SET NULL;

ALTER TABLE quiz_options
  ADD COLUMN IF NOT EXISTS image_id UUID REFERENCES quiz_images(id) ON DELETE SET NULL;

-- Partial indexes: only rows that actually have an image. They make the
-- "is this image still referenced anywhere?" orphan check cheap.
CREATE INDEX IF NOT EXISTS idx_quiz_questions_image ON quiz_questions(image_id) WHERE image_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quiz_options_image   ON quiz_options(image_id)   WHERE image_id IS NOT NULL;
