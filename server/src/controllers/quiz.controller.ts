import { Request, Response, NextFunction } from 'express';
import type { PoolClient } from 'pg';
import { pool, withTransaction } from '../lib/db';
import { UUID_RE, pruneOrphanImages } from '../lib/quizImages';

// Extra time the server allows on questions that contain diagrams, on top
// of the usual 3 s network grace. The client holds the countdown until
// the diagrams have loaded (waiting at most IMAGE_LOAD_MAX_WAIT_MS in
// src/utils/quizTiming.ts, currently 8 s) and only then starts the clock
// — but the server stamps current_question_started_at when it SENDS the
// question, so its cutoff has to leave room for that wait. Keep this
// larger than the client's maximum wait.
const IMAGE_LOAD_GRACE_SECONDS = 10;

// Thrown from inside a transaction callback to abort + roll back with a
// specific HTTP status. error.middleware.ts already honors err.status,
// so this reaches the client as a normal JSON error response.
class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

const hasText = (v: unknown): boolean => typeof v === 'string' && v.trim().length > 0;

// A diagram reference is either absent (null/undefined) or a UUID.
const isValidImageRef = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === 'string' && UUID_RE.test(v));

// Shared by createQuiz and updateQuiz so the two can't drift apart.
// Returns an error message, or null if the questions are valid.
//
// Questions and options may now be text, a diagram, or both — but never
// neither. Messages use the question's position, not its text, because a
// diagram-only question has no text to quote.
function validateQuestions(questions: any): string | null {
  if (!Array.isArray(questions) || questions.length === 0) {
    return 'At least one question is required.';
  }
  for (const [i, q] of questions.entries()) {
    const label = `Question ${i + 1}`;
    if (!isValidImageRef(q.image_id)) return `${label} has an invalid diagram reference.`;
    if (!hasText(q.question_text) && !q.image_id) return `${label} needs text or a diagram.`;
    if (!Number.isInteger(q.time_limit_seconds) || q.time_limit_seconds <= 0) {
      return `${label} needs a positive whole-number time limit.`;
    }
    if (q.points !== undefined && (!Number.isInteger(q.points) || q.points <= 0)) {
      return `${label} needs positive whole-number points.`;
    }
    if (!Array.isArray(q.options) || q.options.length !== 4) {
      return `${label} must have exactly 4 options.`;
    }
    for (const [j, o] of q.options.entries()) {
      if (!isValidImageRef(o.image_id)) return `${label}, option ${j + 1} has an invalid diagram reference.`;
      if (!hasText(o.option_text) && !o.image_id) return `${label}, option ${j + 1} needs text or a diagram.`;
    }
    if (q.options.filter((o: any) => o.is_correct).length !== 1) {
      return `${label} must have exactly 1 correct option.`;
    }
  }
  return null;
}

// Every diagram a quiz references must actually exist. The foreign key
// would catch a missing one too, but only as an opaque constraint error
// — and the realistic cause is friendly: an image uploaded, then left
// unsaved in the editor for over an hour until cleanup removed it.
async function assertImagesExist(client: PoolClient, questions: any[]): Promise<void> {
  const ids = [
    ...new Set(
      questions.flatMap((q) => [q.image_id, ...q.options.map((o: any) => o.image_id)]).filter(Boolean)
    ),
  ] as string[];
  if (ids.length === 0) return;
  const found = await client.query(`SELECT id FROM quiz_images WHERE id = ANY($1::uuid[])`, [ids]);
  if (found.rows.length !== ids.length) {
    throw new HttpError(
      400,
      'One or more diagrams are no longer on the server. Please re-attach them and save again.',
      'QUIZ_IMAGE_MISSING'
    );
  }
}

// ── Admin: create quiz with questions ───────────────────────────
// All-or-nothing: a failure partway through inserting questions/options
// rolls the whole quiz back instead of leaving a half-built one behind.
export async function createQuiz(req: Request, res: Response, next: NextFunction) {
  try {
    const { title, slug, description, negative_marking, calculator_enabled, status, questions } = req.body;

    if (!title?.trim() || !slug?.trim()) {
      return res.status(400).json({ success: false, message: 'Title and slug are required.' });
    }
    if (status !== undefined && status !== 'draft' && status !== 'published') {
      return res.status(400).json({ success: false, message: "Status must be 'draft' or 'published'." });
    }
    const questionError = validateQuestions(questions);
    if (questionError) {
      return res.status(400).json({ success: false, message: questionError });
    }

    const quiz = await withTransaction(async (client) => {
      await assertImagesExist(client, questions);
      const quizResult = await client.query(
        `INSERT INTO quizzes (title, slug, description, negative_marking, calculator_enabled, status)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [title.trim(), slug.trim(), description ?? null, !!negative_marking, !!calculator_enabled, status ?? 'draft']
      );
      const created = quizResult.rows[0];

      for (const [i, q] of questions.entries()) {
        const qResult = await client.query(
          `INSERT INTO quiz_questions (quiz_id, question_text, time_limit_seconds, points, order_index, image_id)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [created.id, q.question_text ?? '', q.time_limit_seconds, q.points ?? 1, i, q.image_id ?? null]
        );
        const questionId = qResult.rows[0].id;
        for (const [j, opt] of q.options.entries()) {
          await client.query(
            `INSERT INTO quiz_options (question_id, option_text, is_correct, order_index, image_id)
             VALUES ($1, $2, $3, $4, $5)`,
            [questionId, opt.option_text ?? '', !!opt.is_correct, j, opt.image_id ?? null]
          );
        }
      }
      return created;
    });

    res.status(201).json(quiz);
  } catch (err) {
    next(err);
  }
}

// ── Admin: list every quiz (drafts included) for the admin panel ─
export async function listQuizzesAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await pool.query(
      `SELECT z.id, z.title, z.slug, z.description, z.negative_marking, z.calculator_enabled,
              z.status, z.created_at,
              (SELECT COUNT(*) FROM quiz_questions q WHERE q.quiz_id = z.id)::int AS question_count,
              (SELECT COUNT(*) FROM quiz_attempts a WHERE a.quiz_id = z.id)::int AS attempt_count
       FROM quizzes z
       ORDER BY z.created_at DESC`
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
}

// ── Admin: one quiz in full, answer key included, for editing ───
// Unlike the public getQuizDetail, this exposes is_correct — it's only
// reachable behind requireAdminSession (quiz.routes.ts).
export async function getQuizAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    const { id: quizId } = req.params;
    const quizResult = await pool.query(
      `SELECT id, title, slug, description, negative_marking, calculator_enabled, status
       FROM quizzes WHERE id = $1`,
      [quizId]
    );
    if (quizResult.rows.length === 0) return res.status(404).json({ success: false, message: 'Quiz not found' });

    const [questionsResult, optionsResult, attemptsResult] = await Promise.all([
      pool.query(
        `SELECT id, question_text, time_limit_seconds, points, image_id
         FROM quiz_questions WHERE quiz_id = $1 ORDER BY order_index`,
        [quizId]
      ),
      pool.query(
        `SELECT o.question_id, o.option_text, o.is_correct, o.image_id
         FROM quiz_options o JOIN quiz_questions q ON q.id = o.question_id
         WHERE q.quiz_id = $1 ORDER BY o.order_index`,
        [quizId]
      ),
      pool.query(`SELECT COUNT(*)::int AS n FROM quiz_attempts WHERE quiz_id = $1`, [quizId]),
    ]);

    const optionsByQuestion = new Map<string, { option_text: string; is_correct: boolean; image_id: string | null }[]>();
    for (const o of optionsResult.rows) {
      const list = optionsByQuestion.get(o.question_id) ?? [];
      list.push({ option_text: o.option_text, is_correct: o.is_correct, image_id: o.image_id });
      optionsByQuestion.set(o.question_id, list);
    }

    res.json({
      ...quizResult.rows[0],
      attempt_count: attemptsResult.rows[0].n,
      questions: questionsResult.rows.map((q) => ({ ...q, options: optionsByQuestion.get(q.id) ?? [] })),
    });
  } catch (err) {
    next(err);
  }
}

// ── Admin: update a quiz ────────────────────────────────────────
// Questions are matched by id and updated IN PLACE rather than deleted
// and recreated. That matters: quiz_answers.question_id cascades on
// delete, so recreating questions would silently wipe every past
// attempt's answer history, and attempts track their position by
// order_index, so reshaping the question list mid-flight would point
// people at the wrong question. Options are updated by (question_id,
// order_index) — there are always exactly 4, in fixed slots — so their
// ids (which quiz_answers.selected_option_id references) never change.
//
// Rule, enforced here and not just in the UI: metadata and in-place
// question edits are always allowed; adding, removing, or reordering
// questions is only allowed while the quiz has zero attempts.
export async function updateQuiz(req: Request, res: Response, next: NextFunction) {
  try {
    const { id: quizId } = req.params;
    const { title, slug, description, negative_marking, calculator_enabled, status, questions } = req.body;

    if (!title?.trim() || !slug?.trim()) {
      return res.status(400).json({ success: false, message: 'Title and slug are required.' });
    }
    if (status !== 'draft' && status !== 'published') {
      return res.status(400).json({ success: false, message: "Status must be 'draft' or 'published'." });
    }
    const questionError = validateQuestions(questions);
    if (questionError) {
      return res.status(400).json({ success: false, message: questionError });
    }

    const updated = await withTransaction(async (client) => {
      // FOR UPDATE (not just a plain read): it conflicts with the
      // key-share lock a new attempt's foreign key takes on this row, so
      // nobody can start an attempt between the attempt-count check
      // below and the questions actually being changed.
      const locked = await client.query(`SELECT id FROM quizzes WHERE id = $1 FOR UPDATE`, [quizId]);
      if (locked.rows.length === 0) throw new HttpError(404, 'Quiz not found.');

      await assertImagesExist(client, questions);

      const existingResult = await client.query(
        `SELECT id FROM quiz_questions WHERE quiz_id = $1 ORDER BY order_index`,
        [quizId]
      );
      const existingIds: string[] = existingResult.rows.map((r) => r.id);
      const existingSet = new Set(existingIds);

      // A submitted id only counts if it really belongs to THIS quiz;
      // anything else is treated as a brand-new question.
      const submittedIds: (string | null)[] = questions.map((q: any) =>
        q.id && existingSet.has(q.id) ? q.id : null
      );
      const keepIds = submittedIds.filter((x): x is string => x !== null);
      if (new Set(keepIds).size !== keepIds.length) {
        throw new HttpError(400, 'The same question appears more than once.');
      }

      const structureUnchanged =
        submittedIds.length === existingIds.length && submittedIds.every((sid, i) => sid === existingIds[i]);

      if (!structureUnchanged) {
        const attemptResult = await client.query(
          `SELECT COUNT(*)::int AS n FROM quiz_attempts WHERE quiz_id = $1`,
          [quizId]
        );
        const attemptCount: number = attemptResult.rows[0].n;
        if (attemptCount > 0) {
          throw new HttpError(
            409,
            `This quiz already has ${attemptCount} attempt${attemptCount === 1 ? '' : 's'}, so questions can't be added, removed, or reordered — only edited in place.`,
            'QUIZ_HAS_ATTEMPTS'
          );
        }
      }

      const quizResult = await client.query(
        `UPDATE quizzes
         SET title = $1, slug = $2, description = $3, negative_marking = $4,
             calculator_enabled = $5, status = $6, updated_at = now()
         WHERE id = $7 RETURNING *`,
        [title.trim(), slug.trim(), description ?? null, !!negative_marking, !!calculator_enabled, status, quizId]
      );

      // Removed questions. Only reachable when there are zero attempts —
      // any removal makes structureUnchanged false, which the check
      // above already rejected if attempts exist.
      await client.query(
        `DELETE FROM quiz_questions WHERE quiz_id = $1 AND id <> ALL($2::uuid[])`,
        [quizId, keepIds]
      );

      for (const [i, q] of questions.entries()) {
        const existingId = submittedIds[i];
        if (existingId) {
          await client.query(
            `UPDATE quiz_questions
             SET question_text = $1, time_limit_seconds = $2, points = $3, order_index = $4, image_id = $5
             WHERE id = $6 AND quiz_id = $7`,
            [q.question_text ?? '', q.time_limit_seconds, q.points ?? 1, i, q.image_id ?? null, existingId, quizId]
          );
          for (const [j, opt] of q.options.entries()) {
            await client.query(
              `UPDATE quiz_options SET option_text = $1, is_correct = $2, image_id = $3
               WHERE question_id = $4 AND order_index = $5`,
              [opt.option_text ?? '', !!opt.is_correct, opt.image_id ?? null, existingId, j]
            );
          }
        } else {
          const qResult = await client.query(
            `INSERT INTO quiz_questions (quiz_id, question_text, time_limit_seconds, points, order_index, image_id)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [quizId, q.question_text ?? '', q.time_limit_seconds, q.points ?? 1, i, q.image_id ?? null]
          );
          for (const [j, opt] of q.options.entries()) {
            await client.query(
              `INSERT INTO quiz_options (question_id, option_text, is_correct, order_index, image_id)
               VALUES ($1, $2, $3, $4, $5)`,
              [qResult.rows[0].id, opt.option_text ?? '', !!opt.is_correct, j, opt.image_id ?? null]
            );
          }
        }
      }

      return quizResult.rows[0];
    });

    res.json(updated);
    // Diagrams that were replaced or removed are now unreferenced. Sweep
    // them up AFTER responding so a housekeeping hiccup can never fail a
    // save that already succeeded.
    pruneOrphanImages().catch((e) => console.error('[quiz-images] cleanup failed:', e));
  } catch (err) {
    next(err);
  }
}

// ── Admin: delete a quiz ────────────────────────────────────────
// Cascades to its questions, options, attempts, and answers — i.e. the
// leaderboard for this quiz goes with it. The admin UI warns about this
// with the real attempt count before calling this.
export async function deleteQuiz(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await pool.query(`DELETE FROM quizzes WHERE id = $1 RETURNING id`, [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ success: false, message: 'Quiz not found' });
    res.json({ success: true });
    // Its questions (and their diagram references) just cascaded away, so
    // any diagrams only this quiz used are now unreferenced. Without this
    // sweep, deleting a quiz would never give its storage back.
    pruneOrphanImages().catch((e) => console.error('[quiz-images] cleanup failed:', e));
  } catch (err) {
    next(err);
  }
}

// ── Public: list published quizzes ──────────────────────────────
export async function listQuizzes(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await pool.query(
      `SELECT z.id, z.title, z.slug, z.description, COUNT(q.id) AS question_count
       FROM quizzes z LEFT JOIN quiz_questions q ON q.quiz_id = z.id
       WHERE z.status = 'published'
       GROUP BY z.id ORDER BY z.created_at DESC`
    );
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
}

// ── Public: quiz detail — feeds the intermediate page shown after
//    clicking a quiz from the list, before starting an attempt.
//    points_per_question / time_per_question_seconds come back null
//    when questions aren't uniform, so the frontend can show "varies"
//    instead of a single misleading number.
export async function getQuizDetail(req: Request, res: Response, next: NextFunction) {
  try {
    const { id: quizId } = req.params;
    const quizResult = await pool.query(
      `SELECT id, title, slug, description, negative_marking, calculator_enabled
       FROM quizzes WHERE id = $1 AND status = 'published'`,
      [quizId]
    );
    if (quizResult.rows.length === 0) return res.status(404).json({ success: false, message: 'Quiz not found' });
    const quiz = quizResult.rows[0];

    const statsResult = await pool.query(
      `SELECT COUNT(*) AS question_count,
              COALESCE(SUM(points), 0) AS total_points,
              MIN(points) AS min_points, MAX(points) AS max_points,
              MIN(time_limit_seconds) AS min_time, MAX(time_limit_seconds) AS max_time
       FROM quiz_questions WHERE quiz_id = $1`,
      [quizId]
    );
    const stats = statsResult.rows[0];

    res.json({
      id: quiz.id,
      title: quiz.title,
      slug: quiz.slug,
      description: quiz.description,
      negative_marking: quiz.negative_marking,
      calculator_enabled: quiz.calculator_enabled,
      question_count: parseInt(stats.question_count, 10),
      total_points: parseInt(stats.total_points, 10),
      points_per_question: stats.min_points === stats.max_points ? Number(stats.min_points) : null,
      time_per_question_seconds: stats.min_time === stats.max_time ? Number(stats.min_time) : null,
    });
  } catch (err) {
    next(err);
  }
}

// ── helper: fetch one question (no answer key) + total count ────
async function fetchAttemptQuestion(quizId: string, index: number) {
  const totalResult = await pool.query(`SELECT COUNT(*) FROM quiz_questions WHERE quiz_id = $1`, [quizId]);
  const total = parseInt(totalResult.rows[0].count, 10);
  if (index >= total) return { question: null, total };

  const qResult = await pool.query(
    `SELECT id, question_text, time_limit_seconds, points, image_id FROM quiz_questions
     WHERE quiz_id = $1 ORDER BY order_index OFFSET $2 LIMIT 1`,
    [quizId, index]
  );
  const question = qResult.rows[0];
  // is_correct is deliberately NOT selected — a quiz taker must never
  // receive the answer key.
  const optResult = await pool.query(
    `SELECT id, option_text, image_id FROM quiz_options WHERE question_id = $1 ORDER BY order_index`,
    [question.id]
  );

  return {
    question: {
      question_id: question.id,
      question_text: question.question_text,
      image_id: question.image_id,
      time_limit_seconds: question.time_limit_seconds,
      points: question.points,
      options: optResult.rows,
      index,
      total,
    },
    total,
  };
}

// ── Attempt: start ───────────────────────────────────────────────
// Members only — requireUserSession on this route (quiz.routes.ts)
// guarantees req.userId is set before this handler ever runs.
export async function startAttempt(req: Request, res: Response, next: NextFunction) {
  try {
    const { id: quizId } = req.params;
    const userId = req.userId!;

    const quiz = await pool.query(`SELECT id FROM quizzes WHERE id = $1 AND status = 'published'`, [quizId]);
    if (quiz.rows.length === 0) return res.status(404).json({ success: false, message: 'Quiz not found' });

    const { question } = await fetchAttemptQuestion(quizId, 0);
    if (!question) return res.status(400).json({ success: false, message: 'Quiz has no questions' });

    const attempt = await pool.query(
      `INSERT INTO quiz_attempts (quiz_id, user_id, current_question_index, current_question_started_at, total_points)
       VALUES ($1, $2, 0, now(), (SELECT COALESCE(SUM(points),0) FROM quiz_questions WHERE quiz_id = $1))
       RETURNING id, current_question_started_at`,
      [quizId, userId]
    );

    const deadline = new Date(
      new Date(attempt.rows[0].current_question_started_at).getTime() + question.time_limit_seconds * 1000
    );

    res.status(201).json({
      attempt_id: attempt.rows[0].id,
      question,
      question_deadline: deadline.toISOString(),
    });
  } catch (err) {
    next(err);
  }
}

// ── Attempt: answer current question, server advances or finishes ─
export async function answerQuestion(req: Request, res: Response, next: NextFunction) {
  try {
    const { attemptId } = req.params;
    const { question_id, selected_option_id } = req.body; // selected_option_id may be null (timeout)

    const attemptResult = await pool.query(
      `SELECT qa.*, q.negative_marking FROM quiz_attempts qa
       JOIN quizzes q ON q.id = qa.quiz_id WHERE qa.id = $1`,
      [attemptId]
    );
    const attempt = attemptResult.rows[0];
    if (!attempt) return res.status(404).json({ success: false, message: 'Attempt not found' });
    if (attempt.status !== 'in_progress') return res.status(409).json({ success: false, message: 'Attempt already completed' });

    // has_images: does this question show any diagram — on the question
    // itself or on any of its options? It decides how much extra time the
    // server allows below.
    const qResult = await pool.query(
      `SELECT qq.*,
              (qq.image_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM quiz_options o
                          WHERE o.question_id = qq.id AND o.image_id IS NOT NULL)) AS has_images
       FROM quiz_questions qq
       WHERE qq.quiz_id = $1 ORDER BY qq.order_index OFFSET $2 LIMIT 1`,
      [attempt.quiz_id, attempt.current_question_index]
    );
    const currentQuestion = qResult.rows[0];
    if (!currentQuestion || currentQuestion.id !== question_id) {
      return res.status(409).json({ success: false, message: 'Answer does not match the current question — possible replay or stale client' });
    }

    // Server re-checks the clock — the client's countdown is UX only.
    const elapsed = (Date.now() - new Date(attempt.current_question_started_at).getTime()) / 1000;
    // 3 s grace for network latency, plus — for questions with diagrams —
    // room for the client to finish loading them before its countdown
    // begins (the clock here started when the question was SENT).
    const allowedSeconds =
      currentQuestion.time_limit_seconds + 3 + (currentQuestion.has_images ? IMAGE_LOAD_GRACE_SECONDS : 0);
    const withinTime = elapsed <= allowedSeconds;

    let isCorrect = false;
    if (withinTime && selected_option_id) {
      const optResult = await pool.query(
        `SELECT is_correct FROM quiz_options WHERE id = $1 AND question_id = $2`,
        [selected_option_id, question_id]
      );
      isCorrect = optResult.rows[0]?.is_correct ?? false;
    }

    await pool.query(
      `INSERT INTO quiz_answers (attempt_id, question_id, selected_option_id, is_correct)
       VALUES ($1, $2, $3, $4) ON CONFLICT (attempt_id, question_id) DO NOTHING`,
      [attemptId, question_id, withinTime ? selected_option_id : null, isCorrect]
    );

    // Negative marking only applies to an attempted-and-wrong answer —
    // never to a skipped/timed-out question (selected_option_id null).
    const wasAttempted = withinTime && !!selected_option_id;
    const scoreDelta = isCorrect
      ? currentQuestion.points
      : (attempt.negative_marking && wasAttempted ? -currentQuestion.points : 0);
    const nextIndex = attempt.current_question_index + 1;
    const { question: nextQuestion } = await fetchAttemptQuestion(attempt.quiz_id, nextIndex);

    if (!nextQuestion) {
      const finalScoreResult = await pool.query(
        `UPDATE quiz_attempts SET score = score + $1, status = 'completed', completed_at = now()
         WHERE id = $2 RETURNING score, total_points`,
        [scoreDelta, attemptId]
      );
      const correctCountResult = await pool.query(
        `SELECT COUNT(*) FROM quiz_answers WHERE attempt_id = $1 AND is_correct = true`,
        [attemptId]
      );
      const totalQuestionsResult = await pool.query(
        `SELECT COUNT(*) FROM quiz_questions WHERE quiz_id = $1`,
        [attempt.quiz_id]
      );
      const reviewResult = await pool.query(
        `SELECT qq.id AS question_id, qq.question_text,
                qq.image_id AS question_image_id,
                selected_option.option_text AS selected_option_text,
                selected_option.image_id AS selected_option_image_id,
                correct_option.option_text AS correct_option_text,
                correct_option.image_id AS correct_option_image_id,
                COALESCE(qa.is_correct, false) AS is_correct
         FROM quiz_questions qq
         LEFT JOIN quiz_answers qa
           ON qa.question_id = qq.id AND qa.attempt_id = $1
         LEFT JOIN quiz_options selected_option
           ON selected_option.id = qa.selected_option_id
          AND selected_option.question_id = qq.id
         LEFT JOIN quiz_options correct_option
           ON correct_option.question_id = qq.id AND correct_option.is_correct = true
         WHERE qq.quiz_id = $2
         ORDER BY qq.order_index`,
        [attemptId, attempt.quiz_id]
      );
      return res.json({
        correct: isCorrect,
        completed: true,
        final_score: finalScoreResult.rows[0].score,
        total_points: finalScoreResult.rows[0].total_points,
        correct_count: parseInt(correctCountResult.rows[0].count, 10),
        total_questions: parseInt(totalQuestionsResult.rows[0].count, 10),
        review: reviewResult.rows,
      });
    }

    await pool.query(
      `UPDATE quiz_attempts
       SET score = score + $1, current_question_index = $2, current_question_started_at = now()
       WHERE id = $3`,
      [scoreDelta, nextIndex, attemptId]
    );

    const deadline = new Date(Date.now() + nextQuestion.time_limit_seconds * 1000);
    res.json({
      correct: isCorrect,
      completed: false,
      next_question: nextQuestion,
      next_question_deadline: deadline.toISOString(),
    });
  } catch (err) {
    next(err);
  }
}

// ── Toppers / leaderboard ────────────────────────────────────────
export async function getLeaderboard(req: Request, res: Response, next: NextFunction) {
  try {
    const { id: quizId } = req.params;
    const result = await pool.query(
    `SELECT qa.id AS attempt_id,
            COALESCE(u.full_name, qa.guest_name) AS display_name,
            qa.score, qa.total_points, qa.completed_at,
            EXTRACT(EPOCH FROM (qa.completed_at - qa.started_at))::INT AS time_taken_seconds,
            (SELECT COUNT(*) FROM quiz_answers WHERE attempt_id = qa.id AND is_correct = true)::INT AS correct_count,
            (SELECT COUNT(*) FROM quiz_questions WHERE quiz_id = qa.quiz_id)::INT AS total_questions
    FROM quiz_attempts qa
    LEFT JOIN users u ON u.id = qa.user_id
    WHERE qa.quiz_id = $1 AND qa.status = 'completed'
    ORDER BY qa.score DESC, time_taken_seconds ASC
    LIMIT 20`,
    [quizId]
  );                                        
    // Empty array when nobody has completed this quiz yet — the frontend
    // (QuizDetailPage) renders a clean "no attempts yet" message for that
    // case rather than an empty table.
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
}