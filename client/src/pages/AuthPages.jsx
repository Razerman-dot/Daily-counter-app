import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext.jsx';
import { authApi } from '../api/endpoints.js';
import ThemeToggle from '../components/ThemeToggle.jsx';
import { CheckIcon, CounterIcon } from '../components/Icons.jsx';
import { MatchHint, PasswordInput, PasswordStrength, passwordProblem } from '../components/PasswordFields.jsx';
import { deviceTimeZone } from '../lib/date.js';

function AuthShell({ title, subtitle, children, footer }) {
  return (
    <div className="flex min-h-screen flex-col">
      <div className="flex justify-end p-3">
        <ThemeToggle />
      </div>
      <div className="flex flex-1 items-start justify-center px-4 pb-16 pt-4 sm:items-center">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex flex-col items-center text-center">
            <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-brand-600 text-white shadow-lg shadow-brand-600/30">
              <CounterIcon className="h-7 w-7" />
            </span>
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
          </div>
          <div className="card p-6">{children}</div>
          {footer && <p className="mt-4 text-center text-sm text-slate-500 dark:text-slate-400">{footer}</p>}
        </div>
      </div>
    </div>
  );
}

function Field({ id, label, error, ...props }) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input id={id} className="input" aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} {...props} />
      {error && (
        <p id={`${id}-error`} className="mt-1 text-xs text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}

const linkClass = 'font-semibold text-brand-600 hover:underline dark:text-brand-400';
const isEmail = (v) => /^\S+@\S+\.\S+$/.test(v.trim());

/** Map API validation details ([{ field, message }]) to { field: message }. */
const fieldErrors = (err) => Object.fromEntries((err.details || []).map((d) => [d.field, d.message]));

export function LoginPage() {
  const { login } = useAuth();
  const [form, setForm] = useState({ email: '', password: '', remember: true });
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submits, setSubmits] = useState(0);

  const submit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmits((n) => n + 1); // hides the password again
    setErrors({});
    try {
      const user = await login(form);
      toast.success(`Welcome back, ${user.name.split(' ')[0]}!`);
      // PublicOnlyRoute redirects to where the user was headed.
    } catch (err) {
      setErrors(fieldErrors(err));
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    // Editing a field clears its error (and the confirm error, which depends on it).
    setErrors((errs) => ({ ...errs, [k]: undefined, confirm: undefined }));
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Log in to keep counting"
      footer={
        <>
          New here?{' '}
          <Link to="/register" className={linkClass}>
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field id="email" label="Email" type="email" autoComplete="email" inputMode="email" required value={form.email} onChange={set('email')} error={errors.email} />
        <PasswordInput
          id="password"
          label="Password"
          autoComplete="current-password"
          required
          value={form.password}
          onChange={set('password')}
          error={errors.password}
          hideSignal={submits}
          labelAction={
            <Link to="/forgot-password" state={{ email: form.email }} className="mb-1.5 text-sm font-medium text-brand-600 hover:underline dark:text-brand-400">
              Forgot password?
            </Link>
          }
        />
        <label className="flex cursor-pointer select-none items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            checked={form.remember}
            onChange={(e) => setForm((f) => ({ ...f, remember: e.target.checked }))}
          />
          Keep me logged in
        </label>
        <button type="submit" className="btn-primary w-full py-3" disabled={submitting || !form.email || !form.password}>
          {submitting ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { register } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submits, setSubmits] = useState(0);

  const validate = () => {
    const e = {};
    if (!form.name.trim()) e.name = 'Name is required';
    if (!isEmail(form.email)) e.email = 'Enter a valid email';
    const problem = passwordProblem(form.password);
    if (problem) e.password = problem;
    if (form.confirm !== form.password) e.confirm = 'Passwords don’t match';
    return e;
  };

  const submit = async (e) => {
    e.preventDefault();
    setSubmits((n) => n + 1);
    const clientErrors = validate();
    setErrors(clientErrors);
    if (Object.keys(clientErrors).length) return;

    setSubmitting(true);
    try {
      // Default the user's "day" to this device's timezone (changeable in Settings).
      const { confirm: _confirm, ...details } = form;
      await register({ ...details, name: form.name.trim(), timezone: deviceTimeZone() });
      toast.success('Account created – start counting!');
    } catch (err) {
      setErrors(fieldErrors(err));
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    // Editing a field clears its error (and the confirm error, which depends on it).
    setErrors((errs) => ({ ...errs, [k]: undefined, confirm: undefined }));
  };

  return (
    <AuthShell
      title="Create your account"
      subtitle="Count anything, one tap at a time"
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className={linkClass}>
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field id="name" label="Name" autoComplete="name" required maxLength={60} value={form.name} onChange={set('name')} error={errors.name} />
        <Field id="email" label="Email" type="email" autoComplete="email" inputMode="email" required value={form.email} onChange={set('email')} error={errors.email} />
        <PasswordInput
          id="password"
          label="Password"
          autoComplete="new-password"
          required
          value={form.password}
          onChange={set('password')}
          error={errors.password}
          hideSignal={submits}
          hint={<PasswordStrength password={form.password} />}
        />
        <PasswordInput
          id="confirm"
          label="Confirm password"
          autoComplete="new-password"
          required
          value={form.confirm}
          onChange={set('confirm')}
          error={errors.confirm}
          hideSignal={submits}
          hint={<MatchHint password={form.password} confirm={form.confirm} />}
        />
        <button type="submit" className="btn-primary w-full py-3" disabled={submitting}>
          {submitting ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthShell>
  );
}

/** /forgot-password – ask for a reset link by email. */
export function ForgotPasswordPage() {
  const location = useLocation();
  // Pre-fill with whatever was typed on the login page.
  const [email, setEmail] = useState(() => location.state?.email || '');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sentMessage, setSentMessage] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (!isEmail(email)) return setError('Enter a valid email');
    setError('');
    setSubmitting(true);
    try {
      const res = await authApi.forgotPassword(email.trim());
      setSentMessage(res.message);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Forgot your password?"
      subtitle="We’ll email you a link to choose a new one"
      footer={
        <>
          Remembered it?{' '}
          <Link to="/login" className={linkClass}>
            Back to log in
          </Link>
        </>
      }
    >
      {sentMessage ? (
        <div className="space-y-4 text-center" role="status">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
            <CheckIcon className="h-6 w-6" />
          </span>
          <p className="text-sm text-slate-600 dark:text-slate-300">{sentMessage}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">The link expires soon and can only be used once.</p>
          <button type="button" className="btn-secondary w-full" onClick={() => setSentMessage('')}>
            Send another link
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field
            id="email"
            label="Email"
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={error}
          />
          <button type="submit" className="btn-primary w-full py-3" disabled={submitting || !email}>
            {submitting ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}

/** /reset-password?token=… – opened from the email. */
export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const navigate = useNavigate();
  const { clearSession } = useAuth();
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [linkError, setLinkError] = useState(/^[a-f0-9]{64}$/i.test(token) ? '' : 'This reset link is invalid or incomplete.');
  const [submitting, setSubmitting] = useState(false);
  const [submits, setSubmits] = useState(0);

  const submit = async (e) => {
    e.preventDefault();
    setSubmits((n) => n + 1);
    const next = {};
    const problem = passwordProblem(form.password);
    if (problem) next.password = problem;
    if (form.confirm !== form.password) next.confirm = 'Passwords don’t match';
    setErrors(next);
    if (Object.keys(next).length) return;

    setSubmitting(true);
    try {
      const res = await authApi.resetPassword(token, form.password);
      clearSession(); // every device, including this one, was logged out
      toast.success(res.message, { duration: 5000 });
      navigate('/login', { replace: true });
    } catch (err) {
      if (err.status === 400 && /invalid or has expired/i.test(err.message)) setLinkError(err.message);
      else {
        setErrors(fieldErrors(err));
        toast.error(err.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    // Editing a field clears its error (and the confirm error, which depends on it).
    setErrors((errs) => ({ ...errs, [k]: undefined, confirm: undefined }));
  };

  if (linkError) {
    return (
      <AuthShell title="Link not valid" subtitle="Reset links expire and can only be used once">
        <div className="space-y-4 text-center">
          <p className="text-sm text-slate-600 dark:text-slate-300">{linkError}</p>
          <Link to="/forgot-password" className="btn-primary w-full">
            Get a new link
          </Link>
          <Link to="/login" className="btn-ghost w-full">
            Back to log in
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" subtitle="You’ll be logged out of all devices">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <PasswordInput
          id="password"
          label="New password"
          autoComplete="new-password"
          required
          autoFocus
          value={form.password}
          onChange={set('password')}
          error={errors.password}
          hideSignal={submits}
          hint={<PasswordStrength password={form.password} />}
        />
        <PasswordInput
          id="confirm"
          label="Confirm new password"
          autoComplete="new-password"
          required
          value={form.confirm}
          onChange={set('confirm')}
          error={errors.confirm}
          hideSignal={submits}
          hint={<MatchHint password={form.password} confirm={form.confirm} />}
        />
        <button type="submit" className="btn-primary w-full py-3" disabled={submitting}>
          {submitting ? 'Saving…' : 'Set new password'}
        </button>
      </form>
    </AuthShell>
  );
}
