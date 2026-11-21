import { useRef } from 'react';
import { ImagePlus, X } from 'lucide-react';
import QuizImage from './QuizImage';

interface ImageSlotProps {
  imageId: string | null | undefined;
  // Used in accessible names, e.g. "question diagram" / "image for option 2".
  label: string;
  busy: boolean;
  error: string | null;
  // The small version that sits inside an option row.
  compact?: boolean;
  onPick: (file: File) => void;
  onRemove: () => void;
}

// Purely presentational: it never uploads anything itself. The editor owns
// the upload (so pasting a screenshot into a text box and clicking this
// button go through the exact same code path).
export default function ImageSlot({ imageId, label, busy, error, compact = false, onPick, onRemove }: ImageSlotProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className={compact ? 'flex items-center gap-2' : 'space-y-2'}>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label={`Upload ${label}`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ''; // let the same file be picked again
          if (file) onPick(file);
        }}
      />

      {imageId ? (
        <div className="flex items-center gap-2">
          <QuizImage imageId={imageId} alt={label} size={compact ? 'mini' : 'thumb'} />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="text-xs font-semibold text-[#1a63ef] hover:underline disabled:opacity-50"
          >
            {compact ? 'Replace' : 'Replace diagram'}
          </button>
          <button
            type="button"
            onClick={onRemove}
            disabled={busy}
            aria-label={`Remove ${label}`}
            className="p-1 rounded text-surface-400 hover:text-red-600 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          aria-label={`Add ${label}`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-surface-300 dark:border-surface-700 px-2.5 py-1.5 text-xs font-medium text-surface-600 dark:text-surface-300 hover:bg-surface-50 dark:hover:bg-surface-800 disabled:opacity-50"
        >
          <ImagePlus className="w-3.5 h-3.5" />
          {compact ? 'Image' : 'Add diagram'}
        </button>
      )}

      {busy && <p role="status" className="text-xs text-surface-400">Uploading…</p>}
      {!compact && !imageId && !busy && (
        <p className="text-xs text-surface-400">
          Tip: screenshot the figure and paste it (Ctrl+V) into the question text box.
        </p>
      )}
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
