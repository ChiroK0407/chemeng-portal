import type { AttemptQuestion } from '../types/quiz.types';

// How long the quiz page waits for a question's diagrams before starting
// the countdown anyway (a stuck or failed image must never freeze the
// quiz). MUST stay below IMAGE_LOAD_GRACE_SECONDS in
// server/src/controllers/quiz.controller.ts (currently 10 s): the server
// starts its own clock when it SENDS the question, so its cutoff for a
// diagram question has to leave room for this wait.
export const IMAGE_LOAD_MAX_WAIT_MS = 8000;

// Every distinct diagram a question needs before it can be read fairly:
// the one on the question itself plus any on its options.
export function imageIdsOf(q: Pick<AttemptQuestion, 'image_id' | 'options'>): string[] {
  const ids = [q.image_id, ...q.options.map((o) => o.image_id)].filter((id): id is string => !!id);
  return [...new Set(ids)];
}
