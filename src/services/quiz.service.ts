import api from '../lib/axios';
import type {
  QuizDraft, QuizDetail, StartAttemptResponse, AnswerResponse, LeaderboardEntry,
  QuizAdminListItem, QuizAdminDetail,
} from '../types/quiz.types';

// Where a diagram is served from. Used as an <img src>, so it has to be
// the API's own URL (not a relative one — the site and API are on
// different domains in production).
export function quizImageUrl(imageId: string): string {
  return `${api.defaults.baseURL ?? ''}/quiz-images/${imageId}`;
}

export const quizService = {
  list: () => api.get('/quizzes').then((r) => r.data),
  detail: (quizId: string) => api.get<QuizDetail>(`/quizzes/${quizId}`).then((r) => r.data),

  // Admin — all behind the shared admin session cookie.
  adminList: () => api.get<QuizAdminListItem[]>('/quizzes/admin/all').then((r) => r.data),
  adminDetail: (quizId: string) => api.get<QuizAdminDetail>(`/quizzes/admin/${quizId}`).then((r) => r.data),
  create: (draft: QuizDraft) => api.post('/quizzes', draft).then((r) => r.data),
  update: (quizId: string, draft: QuizDraft) => api.put(`/quizzes/${quizId}`, draft).then((r) => r.data),
  remove: (quizId: string) => api.delete(`/quizzes/${quizId}`).then((r) => r.data),

  // One image per request, sent as the raw body (NOT JSON/base64 — that
  // would hit the server's 100 KB JSON limit). The explicit Content-Type
  // overrides the instance default of application/json. Resolves to the
  // image's id; uploading the same bytes twice returns the same id.
  uploadImage: (blob: Blob) =>
    api
      .post<{ id: string }>('/quiz-images', blob, { headers: { 'Content-Type': blob.type } })
      .then((r) => r.data.id),

  // Members only — the request relies on the session cookie the browser
  // already sends; the route rejects with 401 if there isn't one.
  startAttempt: (quizId: string) =>
    api.post<StartAttemptResponse>(`/quizzes/${quizId}/attempts`).then((r) => r.data),
  answer: (attemptId: string, questionId: string, selectedOptionId: string | null) =>
    api
      .post<AnswerResponse>(`/quizzes/attempts/${attemptId}/answer`, {
        question_id: questionId,
        selected_option_id: selectedOptionId,
      })
      .then((r) => r.data),
  leaderboard: (quizId: string) =>
    api.get<LeaderboardEntry[]>(`/quizzes/${quizId}/leaderboard`).then((r) => r.data),
};
