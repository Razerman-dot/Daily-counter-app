import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import BackupCard from '../components/BackupCard.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { authApi } from '../api/endpoints.js';
import { MatchHint, PasswordInput, PasswordStrength, passwordProblem } from '../components/PasswordFields.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { useCounters } from '../context/CountersContext.jsx';
import { allTimeZones, deviceTimeZone, dayjs } from '../lib/date.js';
import { useRates } from '../hooks/useRates.js';
import { currencyName, formatMoney } from '../lib/money.js';

/** Show earnings in your own currency too (converted with current rates). */
function CurrencyCard() {
  const { user, updateProfile } = useAuth();
  const { data, error } = useRates(true);
  const [saving, setSaving] = useState(false);
  const current = user.currency || 'USD';

  const options = useMemo(() => {
    const codes = Object.keys(data?.rates || {}).filter((c) => c !== 'USD');
    if (current !== 'USD' && !codes.includes(current)) codes.push(current);
    return codes
      .map((code) => ({ code, name: currencyName(code) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [data, current]);

  const change = async (code) => {
    setSaving(true);
    try {
      await updateProfile({ currency: code });
      toast.success(code === 'USD' ? 'Showing US dollars only' : `Earnings will also show in ${currencyName(code)}`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const rate = current !== 'USD' ? data?.rates?.[current] : null;

  return (
    <div className="card space-y-3 p-5">
      <div>
        <h2 className="font-semibold">Currency</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Pay rates are in US dollars. Pick your currency to also see every amount converted, e.g. $3.36 ≈ {formatMoney(3.36 * (data?.rates?.NGN || 1377), 'NGN')}.
        </p>
      </div>
      <label className="label" htmlFor="currency">
        Also show amounts in
      </label>
      <select id="currency" className="input" value={current} disabled={saving} onChange={(e) => change(e.target.value)}>
        <option value="USD">US dollars only</option>
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.code} – {o.name}
          </option>
        ))}
      </select>
      {error && !data && (
        <p className="text-xs text-amber-700 dark:text-amber-300">Exchange rates can’t be loaded right now, so amounts show in US dollars.</p>
      )}
      {data && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {rate ? (
            <>
              Today: <strong className="text-slate-700 dark:text-slate-200">$1 = {formatMoney(rate, current)}</strong> ·{' '}
            </>
          ) : null}
          Rates updated {data.updatedAt ? dayjs(data.updatedAt).format('D MMM, HH:mm') : 'recently'} (about once a day)
          {data.stale ? ' – showing the last rates we could get' : ''} ·{' '}
          <a href={data.provider?.url || 'https://www.exchangerate-api.com'} target="_blank" rel="noopener noreferrer" className="underline hover:text-brand-600">
            Rates By Exchange Rate API
          </a>
        </p>
      )}
    </div>
  );
}

/** Profile (name), timezone (defines when your day starts) and theme. */
export default function SettingsPage() {
  const { user, updateProfile, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const { refresh } = useCounters();
  const [name, setName] = useState(user.name);
  const [timezone, setTimezone] = useState(user.timezone);
  const [saving, setSaving] = useState(false);

  const zones = useMemo(() => {
    const list = allTimeZones();
    return list.includes(user.timezone) ? list : [user.timezone, ...list];
  }, [user.timezone]);
  const device = deviceTimeZone();
  const dirty = name.trim() !== user.name || timezone !== user.timezone;

  const localTime = (() => {
    try {
      return dayjs().tz(timezone).format('ddd D MMM, HH:mm');
    } catch {
      return '';
    }
  })();

  const save = async (e) => {
    e.preventDefault();
    if (!name.trim()) return toast.error('Name is required');
    setSaving(true);
    try {
      const changes = {};
      if (name.trim() !== user.name) changes.name = name.trim();
      if (timezone !== user.timezone) changes.timezone = timezone;
      await updateProfile(changes);
      if (changes.timezone) await refresh(); // "today" may now be a different day
      toast.success('Settings saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">Settings</h1>

      <form onSubmit={save} className="card space-y-5 p-5">
        <div>
          <label className="label" htmlFor="name">
            Name
          </label>
          <input id="name" className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label className="label" htmlFor="email">
              Email
            </label>
            {user.emailVerified ? (
              <span className="mb-1.5 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                Confirmed
              </span>
            ) : (
              <span className="mb-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                Not confirmed
              </span>
            )}
          </div>
          <input id="email" className="input opacity-70" value={user.email} disabled />
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">Change it in “Email address” below.</p>
        </div>

        <div>
          <label className="label" htmlFor="tz">
            Timezone
          </label>
          <select id="tz" className="input" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Your day starts at midnight in this timezone. Local time there: {localTime}.
            {device !== timezone && (
              <>
                {' '}
                <button type="button" className="font-medium text-brand-600 underline dark:text-brand-400" onClick={() => setTimezone(device)}>
                  Use this device’s timezone ({device})
                </button>
              </>
            )}
          </p>
        </div>

        <button type="submit" className="btn-primary w-full sm:w-auto" disabled={!dirty || saving}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </form>

      <div className="card flex items-center justify-between p-5">
        <div>
          <div className="font-medium">Dark mode</div>
          <div className="text-sm text-slate-500">Saved on this device</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={theme === 'dark'}
          onClick={toggle}
          className={`relative h-7 w-12 rounded-full transition ${theme === 'dark' ? 'bg-brand-600' : 'bg-slate-300'}`}
        >
          <span className="sr-only">Toggle dark mode</span>
          <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${theme === 'dark' ? 'left-6' : 'left-1'}`} />
        </button>
      </div>

      <CurrencyCard />

      <BackupCard />

      <ChangeEmailCard />

      <ChangePasswordCard />

      <SessionsCard />

      <button type="button" className="btn-secondary w-full" onClick={() => logout().then(() => toast.success('Logged out'))}>
        Log out
      </button>

      <DeleteAccountCard />
    </div>
  );
}

const EMPTY_PASSWORDS = { current: '', next: '', confirm: '' };

/** Change password (for logged-in users). Other devices get logged out. */
function ChangePasswordCard() {
  const { user, changePassword } = useAuth();
  const [form, setForm] = useState(EMPTY_PASSWORDS);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [submits, setSubmits] = useState(0);

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((errs) => ({ ...errs, [k]: undefined, confirm: undefined }));
  };

  const submit = async (e) => {
    e.preventDefault();
    setSubmits((n) => n + 1); // hide all passwords again
    const next = {};
    if (!form.current) next.current = 'Enter your current password';
    const problem = passwordProblem(form.next);
    if (problem) next.next = problem;
    else if (form.next === form.current) next.next = 'New password must be different from your current password';
    if (form.confirm !== form.next) next.confirm = 'Passwords don’t match';
    setErrors(next);
    if (Object.keys(next).length) return;

    setSaving(true);
    try {
      await changePassword(form.current, form.next);
      setForm(EMPTY_PASSWORDS);
      setErrors({});
      toast.success('Password changed. Your other devices were logged out.', { duration: 5000 });
    } catch (err) {
      const byField = Object.fromEntries((err.details || []).map((d) => [d.field, d.message]));
      setErrors({ current: byField.currentPassword, next: byField.newPassword });
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="card space-y-4 p-5" noValidate>
      <div>
        <h2 className="font-semibold">Change password</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {user.passwordChangedAt ? `Last changed ${dayjs(user.passwordChangedAt).format('D MMM YYYY')}. ` : ''}
          You’ll stay logged in here; other devices will be logged out.
        </p>
      </div>
      {/* Hidden username field helps password managers save the new password. */}
      <input type="email" name="username" autoComplete="username" value={user.email} readOnly hidden />
      <PasswordInput
        id="current-password"
        label="Current password"
        autoComplete="current-password"
        value={form.current}
        onChange={set('current')}
        error={errors.current}
        hideSignal={submits}
      />
      <PasswordInput
        id="new-password"
        label="New password"
        autoComplete="new-password"
        value={form.next}
        onChange={set('next')}
        error={errors.next}
        hideSignal={submits}
        hint={<PasswordStrength password={form.next} />}
      />
      <PasswordInput
        id="confirm-password"
        label="Confirm new password"
        autoComplete="new-password"
        value={form.confirm}
        onChange={set('confirm')}
        error={errors.confirm}
        hideSignal={submits}
        hint={<MatchHint password={form.next} confirm={form.confirm} />}
      />
      <button type="submit" className="btn-primary w-full sm:w-auto" disabled={saving || !form.current || !form.next || !form.confirm}>
        {saving ? 'Changing…' : 'Change password'}
      </button>
    </form>
  );
}

/** "Log out of all devices" – e.g. after using a shared or lost phone. */
function SessionsCard() {
  const { logoutAll } = useAuth();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);

  const confirm = async () => {
    try {
      await logoutAll();
      toast.success('Logged out of all devices');
      navigate('/login', { replace: true });
    } catch (err) {
      setConfirming(false);
      toast.error(err.message);
    }
  };

  return (
    <div className="card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <div className="font-medium">Log out everywhere</div>
        <div className="text-sm text-slate-500 dark:text-slate-400">Ends your session on every phone, tablet and computer, including this one.</div>
      </div>
      <button type="button" className="btn-secondary shrink-0" onClick={() => setConfirming(true)}>
        Log out all devices
      </button>
      <ConfirmDialog
        open={confirming}
        title="Log out of all devices?"
        message="You’ll need to log in again everywhere, including on this device. Your counts are safe."
        confirmLabel="Log out everywhere"
        danger
        onConfirm={confirm}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}

const isEmail = (v) => /^\S+@\S+\.\S+$/.test(v.trim());

/**
 * Change email. The new address gets a link; the email only changes once it's
 * clicked, so a typo can't lock anyone out of their account.
 */
function ChangeEmailCard() {
  const { user, changeEmail, cancelEmailChange } = useAuth();
  const [form, setForm] = useState({ newEmail: '', password: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [submits, setSubmits] = useState(0);

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((errs) => ({ ...errs, [k]: undefined }));
  };

  const submit = async (e) => {
    e.preventDefault();
    setSubmits((n) => n + 1);
    const next = {};
    if (!isEmail(form.newEmail)) next.newEmail = 'Enter a valid email';
    else if (form.newEmail.trim().toLowerCase() === user.email) next.newEmail = 'That’s already your email';
    if (!form.password) next.password = 'Enter your current password';
    setErrors(next);
    if (Object.keys(next).length) return;

    setBusy(true);
    try {
      const res = await changeEmail(form.newEmail.trim(), form.password);
      setForm({ newEmail: '', password: '' });
      toast.success(res.message, { duration: 6000 });
    } catch (err) {
      setErrors(Object.fromEntries((err.details || []).map((d) => [d.field, d.message])));
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    try {
      toast.success((await authApi.resendVerification()).message, { duration: 5000 });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      await cancelEmailChange();
      toast.success('Email change cancelled');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card space-y-4 p-5">
      <div>
        <h2 className="font-semibold">Email address</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          You log in with <strong className="break-all">{user.email}</strong>.
          {!user.emailVerified && !user.pendingEmail && ' It isn’t confirmed yet.'}
        </p>
      </div>

      {user.pendingEmail ? (
        <div className="space-y-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" role="status">
          <p>
            Waiting for you to confirm <strong className="break-all">{user.pendingEmail}</strong>. Open the link we sent there – your
            email changes when you click it.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={resend} disabled={busy}>
              Resend link
            </button>
            <button type="button" className="btn-ghost" onClick={cancel} disabled={busy}>
              Cancel change
            </button>
          </div>
        </div>
      ) : (
        <>
          {!user.emailVerified && (
            <button type="button" className="btn-secondary" onClick={resend} disabled={busy}>
              Send confirmation link again
            </button>
          )}
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div>
              <label className="label" htmlFor="new-email">
                New email
              </label>
              <input
                id="new-email"
                className="input"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={form.newEmail}
                onChange={set('newEmail')}
                aria-invalid={!!errors.newEmail}
                aria-describedby={errors.newEmail ? 'new-email-error' : undefined}
              />
              {errors.newEmail && (
                <p id="new-email-error" className="mt-1 text-xs text-rose-600 dark:text-rose-400">
                  {errors.newEmail}
                </p>
              )}
            </div>
            <PasswordInput
              id="email-password"
              label="Current password"
              autoComplete="current-password"
              value={form.password}
              onChange={set('password')}
              error={errors.password}
              hideSignal={submits}
            />
            <button type="submit" className="btn-primary w-full sm:w-auto" disabled={busy || !form.newEmail || !form.password}>
              {busy ? 'Sending…' : 'Change email'}
            </button>
          </form>
        </>
      )}
    </div>
  );
}

/** Permanently delete the account and every count. */
function DeleteAccountCard() {
  const { deleteAccount } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);

  const ask = (e) => {
    e.preventDefault();
    if (!password) return setError('Enter your password to confirm');
    setError('');
    setConfirming(true);
  };

  const confirm = async () => {
    try {
      await deleteAccount(password);
      toast.success('Your account was deleted. Sorry to see you go!', { duration: 5000 });
      navigate('/register', { replace: true });
    } catch (err) {
      setConfirming(false);
      const field = (err.details || []).find((d) => d.field === 'password');
      setError(field?.message || '');
      toast.error(err.message);
    }
  };

  return (
    <form onSubmit={ask} className="card space-y-4 border-rose-200 p-5 dark:border-rose-500/30" noValidate>
      <div>
        <h2 className="font-semibold text-rose-700 dark:text-rose-400">Delete account</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Permanently deletes your account, all your counters and every day’s count. This can’t be undone. Tip: export your history
          as CSV from the History page first.
        </p>
      </div>
      <PasswordInput
        id="delete-password"
        label="Your password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => {
          setPassword(e.target.value);
          setError('');
        }}
        error={error}
      />
      <button type="submit" className="btn-danger w-full sm:w-auto" disabled={!password}>
        Delete my account
      </button>
      <ConfirmDialog
        open={confirming}
        title="Delete your account for good?"
        message="Your account, counters and all history will be erased right away, and every device will be logged out. This can’t be undone."
        confirmLabel="Yes, delete everything"
        danger
        onConfirm={confirm}
        onCancel={() => setConfirming(false)}
      />
    </form>
  );
}
