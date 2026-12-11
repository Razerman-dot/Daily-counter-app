import { useEffect, useRef, useState } from 'react';

/** Must match MAX_TYPED_COUNT in server/src/validators/schemas.js. */
export const MAX_TYPED_COUNT = 1_000_000;

/** "1,250" / "1 250" / " 42 " -> 1250 / 42. Anything else -> NaN. */
export function parseTypedCount(raw) {
  const cleaned = String(raw).replace(/[\s,]/g, '');
  return /^\d+$/.test(cleaned) ? Number(cleaned) : NaN;
}

/** Returns an error message, or '' when the value can be saved. */
export function typedCountProblem(mode, raw, current) {
  if (String(raw).trim() === '') return 'Enter a number';
  const n = parseTypedCount(raw);
  if (Number.isNaN(n)) return 'Use whole numbers only (0–9)';
  if (mode === 'add' && n < 1) return 'Enter a number bigger than 0';
  if (n > MAX_TYPED_COUNT) return `That’s too big – the most is ${MAX_TYPED_COUNT.toLocaleString()}`;
  if (mode === 'add' && current + n > MAX_TYPED_COUNT) {
    return `Today’s total can be at most ${MAX_TYPED_COUNT.toLocaleString()}`;
  }
  return '';
}

/**
 * Type a number instead of tapping:
 *  - "Add to today": adds it on top of what's there (e.g. you did 25 push-ups).
 *  - "Set today's total": replaces today's number (e.g. fix a mistake).
 */
export default function EnterCountDialog({ open, current: liveCurrent, counterName, onAdd, onSet, onClose }) {
  const [mode, setMode] = useState('add');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // The count when you pressed Add/Set. Saving updates today's count straight
  // away (optimistically), so without this the dialog would recalculate while
  // it's still open and show e.g. "Today will be 56" after adding 4 to 48.
  const [frozenCurrent, setFrozenCurrent] = useState(null);
  const current = frozenCurrent ?? liveCurrent;
  const inputRef = useRef(null);

  // Fresh form each time it opens; Escape closes.
  useEffect(() => {
    if (!open) return undefined;
    setMode('add');
    setValue('');
    setError('');
    setBusy(false);
    setFrozenCurrent(null);
    const previouslyFocused = document.activeElement;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const n = parseTypedCount(value);
  const valid = !typedCountProblem(mode, value, current);
  const preview = valid ? (mode === 'add' ? current + n : n) : null;

  const submit = async (e) => {
    e.preventDefault();
    const problem = typedCountProblem(mode, value, current);
    if (problem) {
      setError(problem);
      inputRef.current?.focus();
      return;
    }
    setFrozenCurrent(current); // keep showing the numbers you saw when you pressed the button
    setBusy(true);
    const ok = await (mode === 'add' ? onAdd(n) : onSet(n));
    setBusy(false);
    if (ok) onClose();
    else setFrozenCurrent(null); // failed: back to the live count so you can retry
  };

  const switchMode = (m) => {
    setMode(m);
    setError('');
    inputRef.current?.focus();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center" data-dialog-open>
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="enter-count-title"
        onSubmit={submit}
        noValidate
        className="card relative w-full max-w-sm space-y-4 p-6"
      >
        <div>
          <h2 id="enter-count-title" className="text-lg font-semibold">
            Enter a number
          </h2>
          <p className="truncate text-sm text-slate-500 dark:text-slate-400">
            {counterName} · today so far: {current.toLocaleString()}
          </p>
        </div>

        <div className="segmented grid w-full grid-cols-2" role="group" aria-label="What should the number do?">
          <button type="button" aria-pressed={mode === 'add'} onClick={() => switchMode('add')}>
            Add to today
          </button>
          <button type="button" aria-pressed={mode === 'set'} onClick={() => switchMode('set')}>
            Set today’s total
          </button>
        </div>

        <div>
          <label htmlFor="typed-count" className="label">
            {mode === 'add' ? 'How many to add?' : 'Today’s total should be'}
          </label>
          <input
            ref={inputRef}
            // Focus during the tap that opened the dialog (not in a timeout), so
            // phones – iOS Safari especially – open the number keyboard right away.
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            id="typed-count"
            className="input text-center text-3xl font-bold tabular-nums"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            enterKeyHint="done"
            placeholder={mode === 'add' ? 'e.g. 25' : String(current)}
            maxLength={12}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError('');
            }}
            aria-invalid={!!error}
            aria-describedby="typed-count-help"
          />
          <p
            id="typed-count-help"
            className={`mt-1.5 min-h-[1rem] text-center text-xs ${error ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}
            aria-live="polite"
          >
            {error ||
              (preview !== null
                ? `Today will be ${preview.toLocaleString()}`
                : mode === 'add'
                  ? 'Adds on top of today’s count'
                  : 'Replaces today’s count')}
          </p>
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !value.trim()}>
            {busy ? 'Saving…' : mode === 'add' ? 'Add' : 'Set total'}
          </button>
        </div>
      </form>
    </div>
  );
}
