// This is the exact shape to paste into a prompt for any AI agent
// generating quiz questions — e.g.:
//   "Generate 10 chemical engineering thermodynamics questions as a
//    JSON array matching this TypeScript type: <paste QuizImportQuestion[]>
//    Exactly 4 options per question, exactly one correct."

export interface QuizImportQuestion {
  question_text: string;
  time_limit_seconds: number;   // e.g. 20
  points?: number;              // defaults to 1 if omitted
  options: [string, string, string, string]; // exactly 4
  correct_index: 0 | 1 | 2 | 3; // which of the 4 is correct
}

export type QuizImportFile = QuizImportQuestion[];

// ── What the admin form / API actually works with ────────────────
export interface QuizOption {
  // May be empty when the option is a diagram only — but never both empty
  // (see getQuestionProblem in utils/quizDraft.ts).
  option_text: string;
  is_correct: boolean;
  // Id of an uploaded diagram (GET /api/quiz-images/:id), or null/absent.
  image_id?: string | null;
}

export interface QuizQuestionDraft {
  // Only present on questions loaded from the server for editing. It's
  // sent back on save so the backend can update that question in place
  // (keeping its attempt history attached) rather than treating it as
  // brand new. Freshly added or JSON-imported questions have no id.
  id?: string;
  // May be empty when the question is a diagram only.
  question_text: string;
  // Diagram shown with the question text, or null/absent.
  image_id?: string | null;
  time_limit_seconds: number;
  points: number;
  options: QuizOption[]; // length 4, enforced in the UI
}

export interface QuizDraft {
  title: string;
  slug: string;
  description?: string;
  negative_marking: boolean;
  calculator_enabled: boolean;
  status: 'draft' | 'published';
  questions: QuizQuestionDraft[];
}

// ── Admin panel: the list of cards, and one quiz loaded for editing ─
export interface QuizAdminListItem {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  negative_marking: boolean;
  calculator_enabled: boolean;
  status: 'draft' | 'published';
  created_at: string;
  question_count: number;
  attempt_count: number;
}

export interface QuizAdminDetail {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  negative_marking: boolean;
  calculator_enabled: boolean;
  status: 'draft' | 'published';
  // Drives which edits are allowed: with attempts > 0 the server refuses
  // to add/remove/reorder questions (editing them in place is still fine).
  attempt_count: number;
  questions: QuizQuestionDraft[]; // each carries its id
}

// ── Quiz detail — feeds the intermediate page shown after clicking a
//    quiz from the list, before starting an attempt.
export interface QuizDetail {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  negative_marking: boolean;
  calculator_enabled: boolean;
  question_count: number;
  total_points: number;
  points_per_question: number | null;        // null when questions aren't uniform
  time_per_question_seconds: number | null;  // null when questions aren't uniform
}

// ── Attempt-taking (one question at a time from the server) ──────
export interface AttemptQuestion {
  question_id: string;
  question_text: string;
  image_id: string | null; // diagram shown with the question, if any
  time_limit_seconds: number;
  points: number;
  // option_text may be '' when the option is a diagram only.
  options: { id: string; option_text: string; image_id: string | null }[]; // no is_correct — never sent to client
  index: number;   // 0-based position in quiz
  total: number;   // total question count
}

export interface StartAttemptResponse {
  attempt_id: string;
  question: AttemptQuestion;
  question_deadline: string; // ISO timestamp, server-computed
}

export interface AttemptReviewQuestion {
  question_id: string;
  question_text: string;
  question_image_id: string | null;
  // null = skipped / timed out. NOTE: '' (empty string) is NOT null — it
  // means "answered with an option that is a diagram only".
  selected_option_text: string | null;
  selected_option_image_id: string | null;
  correct_option_text: string;
  correct_option_image_id: string | null;
  is_correct: boolean;
}

export type AnswerResponse =
  | {
      correct: boolean;
      completed: false;
      next_question: AttemptQuestion;
      next_question_deadline: string;
    }
  | {
      correct: boolean;
      completed: true;
      final_score: number;
      total_points: number;
      correct_count: number;
      total_questions: number;
      review: AttemptReviewQuestion[];
    };

export interface LeaderboardEntry {
  attempt_id: string;
  display_name: string;
  score: number;
  total_points: number;
  completed_at: string;
  time_taken_seconds: number;
  correct_count: number;      // added
  total_questions: number;    // added
}
