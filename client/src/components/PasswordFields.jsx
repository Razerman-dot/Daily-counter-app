import { useEffect, useId, useState } from 'react';
import { CheckIcon, EyeIcon, EyeOffIcon } from './Icons.jsx';

/**
 * Password rules – must match the API (server/src/validators/schemas.js).
 * Each rule is shown as a live checklist under "new password" fields.
 */
export const PASSWORD_RULES = [
  { id: 'length', label: 'At least 8 characters', test: (p) => p.length >= 8 },
  { id: 'letter', label: 'A letter', test: (p) => /[A-Za-z]/.test(p) },
  { id: 'number', label: 'A number', test: (p) => /\d/.test(p) },
];

export const MAX_PASSWORD_LENGTH = 128;

/** First broken rule as an error message, or '' when the password is valid. */
export function passwordProblem(p) {
  if (p.length > MAX_PASSWORD_LENGTH) return `Password must be at most ${MAX_PASSWORD_LENGTH} characters`;
  if (p.length < 8) return 'Password must be at least 8 characters';
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'Password must include at least one letter and one number';
  return '';
}

/** 0–4 strength score. Required rules first, then bonus points for length/variety. */
export function passwordStrength(p) {
  if (!p) return 0;
  if (passwordProblem(p)) return 1; // doesn't meet the rules yet = weak
  let score = 2;
  if (p.length >= 12) score += 1;
  if ((/[a-z]/.test(p) && /[A-Z]/.test(p)) || /[^A-Za-z0-9]/.test(p)) score += 1;
  return Math.min(score, 4);
}

const STRENGTH = [
  null,
  { label: 'Weak', bar: 'bg-rose-500', text: 'text-rose-600 dark:text-rose-400' },
  { label: 'Fair', bar: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400' },
  { label: 'Good', bar: 'bg-lime-500', text: 'text-lime-700 dark:text-lime-400' },
  { label: 'Strong', bar: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400' },
];

/**
 * Password input with a show/hide (eye) button.
 * `hideSignal`: change this value (e.g. after submitting) to hide the password again.
 */
export function PasswordInput({ id, label, error, hint, hideSignal, labelAction, ...inputProps }) {
  const [visible, setVisible] = useState(false);
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined;

  useEffect(() => {
    setVisible(false);
  }, [hideSignal]);

  return (
    <div>
      <div className="flex items-baseline justify-between">
        <label htmlFor={id} className="label">
          {label}
        </label>
        {labelAction}
      </div>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          className="input pr-12"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={MAX_PASSWORD_LENGTH}
          aria-invalid={!!error}
          aria-describedby={describedBy}
          {...inputProps}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          // Keep focus (and the mobile keyboard) in the input while toggling.
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-xl text-slate-500 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-slate-400 dark:hover:text-slate-100"
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          aria-controls={id}
          title={visible ? 'Hide password' : 'Show password'}
        >
          {visible ? <EyeOffIcon /> : <EyeIcon />}
        </button>
      </div>
      {hint && (
        <div id={`${id}-hint`} className="mt-1.5">
          {hint}
        </div>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-xs text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}

/** Strength bar + live rule checklist, shown under "new password" fields. */
export function PasswordStrength({ password }) {
  const id = useId();
  if (!password) {
    return <p className="text-xs text-slate-500 dark:text-slate-400">Use 8+ characters with at least one letter and one number.</p>;
  }
  const score = passwordStrength(password);
  const s = STRENGTH[score];
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1" aria-hidden="true">
          {[1, 2, 3, 4].map((i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= score ? s.bar : 'bg-slate-200 dark:bg-slate-700'}`} />
          ))}
        </div>
        <span id={id} className={`w-12 text-right text-xs font-semibold ${s.text}`} aria-live="polite">
          {s.label}
        </span>
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="Password requirements">
        {PASSWORD_RULES.map((rule) => {
          const ok = rule.test(password);
          return (
            <li
              key={rule.id}
              className={`flex items-center gap-1 ${ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}
            >
              {ok ? <CheckIcon className="h-3.5 w-3.5" /> : <span className="inline-block h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />}
              {rule.label}
              <span className="sr-only">{ok ? '(done)' : '(missing)'}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** "Passwords match ✓" / "Passwords don't match" under a confirm field. */
export function MatchHint({ password, confirm }) {
  if (!confirm) return null;
  const ok = password === confirm;
  return (
    <p className={`flex items-center gap-1 text-xs ${ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
      {ok && <CheckIcon className="h-3.5 w-3.5" />}
      {ok ? 'Passwords match' : 'Passwords don’t match yet'}
    </p>
  );
}
