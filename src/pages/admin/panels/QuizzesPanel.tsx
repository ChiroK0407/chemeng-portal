import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { quizService } from '../../../services/quiz.service';
import { Input } from '../../../components/ui/Input';
import { Textarea } from '../../../components/ui/Textarea';
import { Button } from '../../../components/ui/Button';
import { Spinner } from '../../../components/ui/Spinner';
import ImageSlot from '../../../components/quiz/ImageSlot';
import { Plus, Trash2, Pencil, X, Calculator, Info } from 'lucide-react';
import { getQuestionProblem, clampSelection, selectionAfterRemoval } from '../../../utils/quizDraft';
import { toDiagramBlob } from '../../../utils/toDiagramBlob';
import { pastedImageFile } from '../../../utils/imagePaste';
import type { QuizDraft, QuizImportQuestion, QuizQuestionDraft } from '../../../types/quiz.types';

function importJsonToDraftQuestions(raw: QuizImportQuestion[]): QuizQuestionDraft[] {
  return raw.map((q, i) => {
    if (!Array.isArray(q.options) || q.options.length !== 4) {
      throw new Error(`Question ${i + 1} ("${q.question_text}") does not have exactly 4 options`);
    }
    if (q.correct_index < 0 || q.correct_index > 3) {
      throw new Error(`Question ${i + 1} has an invalid correct_index`);
    }
    return {
      question_text: q.question_text,
      time_limit_seconds: q.time_limit_seconds,
      points: q.points ?? 1,
      options: q.options.map((text, idx) => ({ option_text: text, is_correct: idx === q.correct_index })),
    };
  });
}

const emptyQuestion = (): QuizQuestionDraft => ({
  question_text: '',
  time_limit_seconds: 20,
  points: 1,
  options: [
    { option_text: '', is_correct: true },
    { option_text: '', is_correct: false },
    { option_text: '', is_correct: false },
    { option_text: '', is_correct: false },
  ],
});

export default function QuizzesPanel() {
  const queryClient = useQueryClient();

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [attemptCount, setAttemptCount] = useState(0);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [negativeMarking, setNegativeMarking] = useState(false);
  const [calculatorEnabled, setCalculatorEnabled] = useState(false);
  const [isPublished, setIsPublished] = useState(true);
  const [questions, setQuestions] = useState<QuizQuestionDraft[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Which diagram slot is mid-upload ('question' or 'option-<n>'), and the
  // last upload error with the slot it belongs to.
  const [imageBusy, setImageBusy] = useState<string | null>(null);
  const [imageError, setImageError] = useState<{ key: string; message: string } | null>(null);

  // What the editor pane shows. Derived (and clamped) on every render
  // rather than stored, so it can't go stale: with nothing clicked yet it
  // falls back to the first question, and it can never point past the end
  // of the list after a removal.
  const activeIndex = clampSelection(selectedIndex, questions.length);
  const activeQuestion = activeIndex === null ? null : questions[activeIndex];
  const readyCount = questions.filter((q) => getQuestionProblem(q) === null).length;

  // Once anyone has attempted a quiz, the server refuses to add, remove,
  // or reorder its questions (attempts track position by index and their
  // answers are keyed by question id) — so the UI hides those controls
  // rather than letting the admin build up changes that will be rejected.
  // Editing existing questions in place is always fine.
  const structureLocked = editingId !== null && attemptCount > 0;

  const { data: quizzes, isLoading } = useQuery({
    queryKey: ['admin-quizzes'],
    queryFn: quizService.adminList,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => quizService.remove(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-quizzes'] }),
    onError: (err: any) => setError(err?.response?.data?.message ?? 'Failed to delete quiz'),
  });

  function resetForm() {
    setShowForm(false);
    setEditingId(null);
    setAttemptCount(0);
    setTitle('');
    setSlug('');
    setDescription('');
    setNegativeMarking(false);
    setCalculatorEnabled(false);
    setIsPublished(true);
    setQuestions([]);
    setSelectedIndex(null);
    setError(null);
    setUploadError(null);
    setImageError(null);
    setImageBusy(null);
  }

  async function startEdit(id: string) {
    setError(null);
    setUploadError(null);
    setImageError(null);
    setLoadingEditId(id);
    try {
      const quiz = await quizService.adminDetail(id);
      setTitle(quiz.title);
      setSlug(quiz.slug);
      setDescription(quiz.description ?? '');
      setNegativeMarking(quiz.negative_marking);
      setCalculatorEnabled(quiz.calculator_enabled);
      setIsPublished(quiz.status === 'published');
      setQuestions(quiz.questions);
      setSelectedIndex(null); // null → the editor opens on question 1
      setAttemptCount(quiz.attempt_count);
      setEditingId(id);
      setShowForm(true);
    } catch (err: any) {
      setError(err?.response?.data?.message ?? 'Failed to load quiz for editing');
    } finally {
      setLoadingEditId(null);
    }
  }

  // Upload fills the palette — every question in the file appears as a
  // circle at once. It doesn't replace manual entry: every field stays
  // editable afterward, and more questions can be added by hand or by
  // uploading again (appends rather than overwrites). Selection is left
  // alone, so the editor shows question 1 on a first upload and doesn't
  // yank you away from what you were editing on later ones.
  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as QuizImportQuestion[];
      if (!Array.isArray(parsed)) throw new Error('JSON must be an array of questions');
      if (parsed.length === 0) throw new Error('That file contains no questions');
      const imported = importJsonToDraftQuestions(parsed);
      setQuestions((prev) => [...prev, ...imported]);
    } catch (err: any) {
      setUploadError(err.message ?? 'Failed to parse file');
    }
    e.target.value = ''; // allow re-uploading the same filename
  }

  function addBlankQuestion() {
    setQuestions((prev) => [...prev, emptyQuestion()]);
    setSelectedIndex(questions.length); // jump to the question just added
  }

  function removeQuestion(index: number) {
    setQuestions((prev) => prev.filter((_, i) => i !== index));
    setSelectedIndex(selectionAfterRemoval(index, questions.length - 1));
  }

  function updateQuestion(index: number, patch: Partial<QuizQuestionDraft>) {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  }

  function updateOption(qIndex: number, oIndex: number, text: string) {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === qIndex
          ? { ...q, options: q.options.map((o, j) => (j === oIndex ? { ...o, option_text: text } : o)) }
          : q
      )
    );
  }

  function setCorrect(qIndex: number, oIndex: number) {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === qIndex ? { ...q, options: q.options.map((o, j) => ({ ...o, is_correct: j === oIndex })) } : q
      )
    );
  }

  function setOptionImage(qIndex: number, oIndex: number, imageId: string | null) {
    setQuestions((prev) =>
      prev.map((q, i) =>
        i === qIndex
          ? { ...q, options: q.options.map((o, j) => (j === oIndex ? { ...o, image_id: imageId } : o)) }
          : q
      )
    );
  }

  // The single path for every way a diagram can arrive — the file picker
  // and pasting a screenshot both end up here. The image is shrunk in the
  // browser, uploaded immediately (so it has an id to save), and attached
  // to the question or option it was meant for.
  //
  // `qIndex` is captured when the upload STARTS, which is safe because
  // nothing that shifts question positions (Remove) or saves the quiz can
  // run until the upload finishes — both are disabled while imageBusy.
  async function attachImage(qIndex: number, target: 'question' | number, file: File) {
    const key = target === 'question' ? 'question' : `option-${target}`;
    setImageError(null);
    setImageBusy(key);
    try {
      const blob = await toDiagramBlob(file);
      const id = await quizService.uploadImage(blob);
      if (target === 'question') updateQuestion(qIndex, { image_id: id });
      else setOptionImage(qIndex, target, id);
    } catch (err: any) {
      setImageError({ key, message: err?.response?.data?.message ?? err?.message ?? 'Upload failed.' });
    } finally {
      setImageBusy(null);
    }
  }

  // Only swallows the paste when the clipboard actually holds an image, so
  // pasting normal text into the same box still works as usual.
  function handleImagePaste(e: React.ClipboardEvent, qIndex: number, target: 'question' | number) {
    const file = pastedImageFile(e);
    if (!file) return;
    e.preventDefault();
    attachImage(qIndex, target, file);
  }

  async function handleSubmit() {
    setError(null);
    setSaving(true);
    try {
      // Only one question is on screen at a time, so an error about
      // "question 7" has to take you to question 7 — jump the editor to
      // the first problem rather than just describing it.
      for (let i = 0; i < questions.length; i++) {
        const problem = getQuestionProblem(questions[i]);
        if (problem) {
          setSelectedIndex(i);
          throw new Error(`Question ${i + 1} ${problem}.`);
        }
      }
      const draft: QuizDraft = {
        title, slug, description,
        negative_marking: negativeMarking,
        calculator_enabled: calculatorEnabled,
        status: isPublished ? 'published' : 'draft',
        questions,
      };
      if (editingId) {
        await quizService.update(editingId, draft);
      } else {
        await quizService.create(draft);
      }
      await queryClient.invalidateQueries({ queryKey: ['admin-quizzes'] });
      resetForm();
    } catch (err: any) {
      setError(err?.response?.data?.message ?? err.message ?? 'Failed to save quiz');
    } finally {
      setSaving(false);
    }
  }

  function handleDelete(id: string, quizTitle: string, questionCount: number, attempts: number) {
    const attemptWarning =
      attempts > 0
        ? ` and all ${attempts} attempt${attempts === 1 ? '' : 's'} (including its leaderboard)`
        : '';
    if (confirm(`Delete "${quizTitle}"? This permanently removes its ${questionCount} question${questionCount === 1 ? '' : 's'}${attemptWarning}.`)) {
      deleteMutation.mutate(id);
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-lg font-bold text-surface-900 dark:text-white">Quizzes</h2>
        {!showForm && (
          <Button size="sm" leftIcon={<Plus className="w-4 h-4" />} onClick={() => setShowForm(true)}>
            New Quiz
          </Button>
        )}
      </div>

      {error && !showForm && <p className="text-sm text-red-600 dark:text-red-400 mb-4">{error}</p>}

      {showForm && (
        <div className="bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 rounded-2xl p-5 mb-6 space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm">{editingId ? 'Edit Quiz' : 'New Quiz'}</h3>
            <button type="button" onClick={resetForm} aria-label="Close editor">
              <X className="w-4 h-4 text-surface-400" />
            </button>
          </div>

          {structureLocked && (
            <div className="flex items-start gap-2 px-4 py-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl text-xs text-amber-800 dark:text-amber-300">
              <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <p>
                This quiz has {attemptCount} attempt{attemptCount === 1 ? '' : 's'}. You can edit each question's text,
                options, time, points, and correct answer, but questions can't be added, removed, or reordered.
                Changes don't re-score past attempts.
              </p>
            </div>
          )}

          <div className="grid gap-4 max-w-xl">
            <Input label="Quiz title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Thermodynamics Basics" />
            <Input label="Slug" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="e.g. thermodynamics-basics" />
            <Textarea label="Description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional short description shown on the quiz list and detail page" />

            <label className="flex items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-surface-300 dark:border-surface-700"
                checked={negativeMarking}
                onChange={(e) => setNegativeMarking(e.target.checked)}
              />
              Negative marking (wrong answers deduct that question's points; skipped questions are never penalized)
            </label>
            <label className="flex items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-surface-300 dark:border-surface-700"
                checked={calculatorEnabled}
                onChange={(e) => setCalculatorEnabled(e.target.checked)}
              />
              Allow on-screen calculator (GATE-style scientific calculator, shown as a floating button during the attempt)
            </label>
            <label className="flex items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-surface-300 dark:border-surface-700"
                checked={isPublished}
                onChange={(e) => setIsPublished(e.target.checked)}
              />
              {editingId
                ? 'Published (unchecked hides it from the public quiz list)'
                : 'Publish immediately (unchecked saves it as a draft, hidden from the public quiz list)'}
            </label>
          </div>

          {!structureLocked && (
            <div className="border-2 border-dashed border-surface-300 dark:border-surface-700 rounded-xl p-4 max-w-xl">
              <label className="block text-sm text-surface-600 dark:text-surface-400 mb-2">
                Upload questions JSON — every question appears in the palette below (ask any AI agent to generate an array
                matching the <code className="px-1 rounded bg-surface-100 dark:bg-surface-800">QuizImportQuestion[]</code> type
                from <code className="px-1 rounded bg-surface-100 dark:bg-surface-800">src/types/quiz.types.ts</code> —
                exactly 4 options + <code className="px-1 rounded bg-surface-100 dark:bg-surface-800">correct_index</code> per question).
                Click any question to edit it, and you can still add more by hand.
              </label>
              <input
                type="file"
                accept="application/json"
                onChange={handleFileUpload}
                className="text-sm text-surface-700 dark:text-surface-300"
              />
              {uploadError && (
                <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{uploadError}</p>
              )}
            </div>
          )}

          <div className="grid md:grid-cols-3 gap-6 items-start">
            {/* ── Left: question palette ─────────────────────────────
                Same circles as the palette on QuizAttemptPage (size, ring,
                green/grey colors, legend) so the admin sees what takers see.
                Here the colors mean "ready to save" vs "incomplete". */}
            <div className="border border-surface-200 dark:border-surface-800 rounded-xl bg-white dark:bg-surface-900 p-5">
              <div className="flex items-baseline justify-between mb-4">
                <h4 className="text-sm font-medium text-surface-900 dark:text-white">Questions</h4>
                {questions.length > 0 && (
                  <span className="text-xs text-surface-400">
                    {readyCount} of {questions.length} ready
                  </span>
                )}
              </div>

              {questions.length === 0 ? (
                <p className="text-xs text-surface-400 italic mb-5">No questions yet.</p>
              ) : (
                <>
                  <div className="grid grid-cols-5 gap-2 mb-5">
                    {questions.map((q, i) => {
                      const isCurrent = i === activeIndex;
                      const colorClass =
                        getQuestionProblem(q) === null
                          ? 'bg-green-500 text-white'
                          : 'bg-surface-200 dark:bg-surface-700 text-surface-600 dark:text-surface-300';
                      return (
                        <button
                          key={q.id ?? `new-${i}`}
                          type="button"
                          aria-label={`Edit question ${i + 1}`}
                          aria-current={isCurrent ? 'true' : undefined}
                          onClick={() => setSelectedIndex(i)}
                          className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-surface-900 ${colorClass} ${
                            isCurrent ? 'ring-2 ring-primary-500 ring-offset-2 ring-offset-white dark:ring-offset-surface-900' : ''
                          }`}
                        >
                          {i + 1}
                        </button>
                      );
                    })}
                  </div>
                  <div className="space-y-1.5 text-xs text-surface-500 mb-5">
                    <div className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full bg-green-500 inline-block" /> Ready
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full bg-surface-200 dark:bg-surface-700 inline-block" /> Incomplete
                    </div>
                  </div>
                </>
              )}

              {!structureLocked && (
                <Button type="button" variant="outline" size="sm" className="w-full" leftIcon={<Plus className="w-4 h-4" />} onClick={addBlankQuestion}>
                  Add question
                </Button>
              )}
            </div>

            {/* ── Right: the question being edited ────────────────── */}
            <div className="md:col-span-2 border border-surface-200 dark:border-surface-800 rounded-xl bg-white dark:bg-surface-900 p-5">
              {activeQuestion === null || activeIndex === null ? (
                <div className="py-12 text-center text-sm text-surface-400">
                  <p>No question selected.</p>
                  <p className="mt-1 text-xs">
                    Use “Add question” on the left{!structureLocked ? ', or upload a JSON file above' : ''}.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between text-sm text-surface-500">
                    <span>
                      Question {activeIndex + 1} of {questions.length}
                    </span>
                    {!structureLocked && (
                      <button
                        type="button"
                        onClick={() => removeQuestion(activeIndex)}
                        disabled={imageBusy !== null}
                        aria-label={`Remove question ${activeIndex + 1}`}
                        className="flex items-center gap-1 text-xs text-surface-400 hover:text-red-600 transition-colors disabled:opacity-40 disabled:hover:text-surface-400"
                      >
                        <Trash2 className="w-4 h-4" /> Remove
                      </button>
                    )}
                  </div>

                  <Input
                    label="Question text"
                    value={activeQuestion.question_text}
                    onChange={(e) => updateQuestion(activeIndex, { question_text: e.target.value })}
                    onPaste={(e) => handleImagePaste(e, activeIndex, 'question')}
                    placeholder="Question text (optional if there's a diagram)"
                  />
                  <ImageSlot
                    imageId={activeQuestion.image_id}
                    label="question diagram"
                    busy={imageBusy === 'question'}
                    error={imageError?.key === 'question' ? imageError.message : null}
                    onPick={(file) => attachImage(activeIndex, 'question', file)}
                    onRemove={() => updateQuestion(activeIndex, { image_id: null })}
                  />
                  <div className="flex gap-4">
                    <Input
                      label="Time (sec)"
                      type="number"
                      min={1}
                      value={activeQuestion.time_limit_seconds}
                      onChange={(e) => updateQuestion(activeIndex, { time_limit_seconds: Number(e.target.value) })}
                      className="w-28"
                    />
                    <Input
                      label="Marks"
                      type="number"
                      min={1}
                      value={activeQuestion.points}
                      onChange={(e) => updateQuestion(activeIndex, { points: Number(e.target.value) })}
                      className="w-28"
                    />
                  </div>

                  <div>
                    <p className="text-sm font-medium text-surface-700 dark:text-surface-300">Options</p>
                    <p className="text-xs text-surface-400 mb-2">
                      Select the circle next to the correct answer. Each option can be text, a diagram, or both.
                    </p>
                    <div className="space-y-2">
                      {activeQuestion.options.map((o, oi) => (
                        <label
                          key={oi}
                          className={`flex items-center gap-2 rounded-lg border p-2 ${
                            o.is_correct
                              ? 'border-green-500 bg-green-50 dark:bg-green-950/20'
                              : 'border-transparent'
                          }`}
                        >
                          <input
                            type="radio"
                            name="correct-option"
                            aria-label={`Mark option ${oi + 1} as correct`}
                            checked={o.is_correct}
                            onChange={() => setCorrect(activeIndex, oi)}
                            className="h-4 w-4 border-surface-300 dark:border-surface-700"
                          />
                          <Input
                            value={o.option_text}
                            onChange={(e) => updateOption(activeIndex, oi, e.target.value)}
                            onPaste={(e) => handleImagePaste(e, activeIndex, oi)}
                            placeholder={`Option ${oi + 1}`}
                            className="flex-1"
                          />
                          <ImageSlot
                            compact
                            imageId={o.image_id}
                            label={`image for option ${oi + 1}`}
                            busy={imageBusy === `option-${oi}`}
                            error={null}
                            onPick={(file) => attachImage(activeIndex, oi, file)}
                            onRemove={() => setOptionImage(activeIndex, oi, null)}
                          />
                          {o.is_correct && (
                            <span className="text-xs font-semibold text-green-600 dark:text-green-400">Correct</span>
                          )}
                        </label>
                      ))}
                    </div>
                    {imageError && imageError.key.startsWith('option-') && (
                      <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
                        Option {Number(imageError.key.slice(7)) + 1}: {imageError.message}
                      </p>
                    )}
                  </div>

                  {getQuestionProblem(activeQuestion) && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      This question {getQuestionProblem(activeQuestion)} before the quiz can be saved.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={handleSubmit}
              isLoading={saving}
              disabled={!title.trim() || !slug.trim() || questions.length === 0 || imageBusy !== null}
            >
              {editingId ? 'Save Changes' : 'Save Quiz'}
            </Button>
            <Button type="button" variant="ghost" onClick={resetForm}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {isLoading ? (
        <Spinner />
      ) : (
        <div className="space-y-2">
          {quizzes?.length === 0 && <p className="text-sm text-surface-400 italic">No quizzes yet.</p>}
          {quizzes?.map((z) => (
            <div
              key={z.id}
              className="flex items-center justify-between gap-4 bg-white dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-xl px-4 py-3"
            >
              <div className="min-w-0">
                <p className="font-semibold text-sm text-surface-900 dark:text-white truncate">{z.title}</p>
                <p className="text-xs text-surface-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={z.status === 'published' ? 'text-green-600' : 'text-amber-600'}>{z.status}</span>
                  <span>· {z.question_count} question{z.question_count === 1 ? '' : 's'}</span>
                  <span>· {z.attempt_count} attempt{z.attempt_count === 1 ? '' : 's'}</span>
                  {z.calculator_enabled && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400 font-semibold">
                      <Calculator className="w-3 h-3" /> Calculator
                    </span>
                  )}
                  {z.negative_marking && (
                    <span className="px-1.5 py-0.5 rounded bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300 font-semibold">
                      Negative marking
                    </span>
                  )}
                </p>
              </div>
              <div className="flex gap-2 flex-shrink-0">
                <button
                  onClick={() => startEdit(z.id)}
                  disabled={loadingEditId === z.id}
                  aria-label={`Edit ${z.title}`}
                  className="p-2 hover:bg-surface-100 dark:hover:bg-surface-800 rounded-lg disabled:opacity-50"
                >
                  <Pencil className="w-4 h-4 text-surface-500" />
                </button>
                <button
                  onClick={() => handleDelete(z.id, z.title, z.question_count, z.attempt_count)}
                  aria-label={`Delete ${z.title}`}
                  className="p-2 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg"
                >
                  <Trash2 className="w-4 h-4 text-red-500" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
