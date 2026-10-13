-- Migration 008: on-screen calculator toggle per quiz.
--
-- Depends on: migration_003_quizzes.sql (quizzes table).
--
-- Mirrors migration_004's negative_marking pattern exactly — a single
-- quiz-level flag, admin-set at creation time. Purely a frontend display
-- decision (whether QuizAttemptPage shows the calculator FAB); nothing
-- server-side ever needs to check it, since the calculator does no
-- network calls and has no bearing on scoring.

ALTER TABLE quizzes
  ADD COLUMN IF NOT EXISTS calculator_enabled BOOLEAN NOT NULL DEFAULT false;
