import type { QuizQuestionDraft } from '../types/quiz.types';

// What's wrong with a question, or null if it's ready to save.
//
// One source of truth for both the palette (green circle = null) and the
// save-time check, so the circle colors and the error messages can never
// disagree about what "complete" means. Mirrors validateQuestions in
// server/src/controllers/quiz.controller.ts — the server remains the real
// gatekeeper; this just surfaces the same rules before a round-trip.
export function getQuestionProblem(q: QuizQuestionDraft): string | null {
  // Text, a diagram, or both — never neither. (An image-only option or
  // question is normal for GATE papers.)
  if (!q.question_text.trim() && !q.image_id) return 'needs question text or a diagram';
  if (q.options.length !== 4 || q.options.some((o) => !o.option_text.trim() && !o.image_id)) {
    return 'needs text or a diagram in all 4 options';
  }
  if (q.options.filter((o) => o.is_correct).length !== 1) return 'needs exactly one correct option';
  if (!Number.isInteger(q.time_limit_seconds) || q.time_limit_seconds < 1) {
    return 'needs a time limit of at least 1 second';
  }
  if (!Number.isInteger(q.points) || q.points < 1) return 'needs at least 1 point';
  return null;
}

// The editor pane always shows exactly one question when any exist. A
// null or out-of-range selection (nothing clicked yet, or the list just
// shrank) falls back to the nearest valid question rather than ever
// pointing at one that doesn't exist.
export function clampSelection(selected: number | null, count: number): number | null {
  if (count === 0) return null;
  return Math.min(Math.max(selected ?? 0, 0), count - 1);
}

// After deleting the question at `removedIndex`, stay on whatever slid
// into its place — or the new last question if the removed one was last.
export function selectionAfterRemoval(removedIndex: number, newCount: number): number | null {
  return newCount === 0 ? null : Math.min(removedIndex, newCount - 1);
}
