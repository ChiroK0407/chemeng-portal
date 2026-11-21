import { useEffect, useRef, useState } from 'react';
import { quizImageUrl } from '../../services/quiz.service';

type Size = 'full' | 'card' | 'thumb' | 'mini';
const SIZE_CLASS: Record<Size, string> = {
  full: 'max-h-80',   // the question's own diagram
  card: 'max-h-48',   // an option shown as a picture card
  thumb: 'max-h-24',  // review tooltip / editor preview
  mini: 'max-h-10',   // option row in the editor
};

// Quiet automatic retries before showing a failure: the realistic cause
// is transient (the free-tier API waking up, a network blip).
const AUTO_RETRIES = 2;

interface QuizImageProps {
  imageId: string;
  alt: string;
  size?: Size;
  className?: string;
  // Offer a Retry button once automatic retries are exhausted. Turn this
  // OFF inside another button (e.g. an answer option) — a button nested in
  // a button is invalid HTML and breaks clicking.
  retryable?: boolean;
}

export default function QuizImage({ imageId, alt, size = 'full', className = '', retryable = true }: QuizImageProps) {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'showing' | 'retrying' | 'failed'>('showing');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const base = quizImageUrl(imageId);
  const src = attempt === 0 ? base : `${base}?retry=${attempt}`;

  function handleError() {
    if (attempt < AUTO_RETRIES) {
      setStatus('retrying');
      timer.current = setTimeout(() => {
        setAttempt((a) => a + 1);
        setStatus('showing');
      }, 800 * (attempt + 1));
    } else {
      setStatus('failed');
    }
  }

  if (status === 'failed') {
    return (
      <span role="alert" className={`inline-flex items-center gap-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300 ${className}`}>
        Diagram couldn’t be loaded.
        {retryable ? (
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => {
              setAttempt((a) => a + 1);
              setStatus('showing');
            }}
          >
            Retry
          </button>
        ) : (
          <span>Try reloading the page.</span>
        )}
      </span>
    );
  }

  if (status === 'retrying') {
    return (
      <span role="status" className={`inline-block rounded-lg border border-surface-200 dark:border-surface-700 px-3 py-2 text-xs text-surface-400 ${className}`}>
        Loading diagram…
      </span>
    );
  }

  return (
    // White backing on purpose, even in dark mode: diagrams are usually
    // black lines on a transparent or white background and would vanish
    // against the dark theme.
    <span className={`inline-block max-w-full rounded-lg border border-surface-200 bg-white p-2 ${className}`}>
      <img src={src} alt={alt} onError={handleError} className={`block h-auto w-auto max-w-full object-contain ${SIZE_CLASS[size]}`} />
    </span>
  );
}
