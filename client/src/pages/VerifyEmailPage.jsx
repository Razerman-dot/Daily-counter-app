import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/endpoints.js';
import { useAuth } from '../context/AuthContext.jsx';
import ThemeToggle from '../components/ThemeToggle.jsx';
import { AlertIcon, CheckIcon } from '../components/Icons.jsx';
import { LoadingState } from '../components/States.jsx';

/**
 * /verify-email?token=… – opened from the confirmation email.
 * Works whether or not you're logged in on this device.
 */
export default function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const { user, refreshUser } = useAuth();
  const [state, setState] = useState(() =>
    /^[a-f0-9]{64}$/i.test(token)
      ? { status: 'loading' }
      : { status: 'error', message: 'This confirmation link is invalid or incomplete.' }
  );
  // The link is single-use: make sure it is only sent once, even when React
  // runs effects twice in development.
  const sent = useRef(false);

  useEffect(() => {
    if (state.status !== 'loading' || sent.current) return;
    sent.current = true;
    authApi
      .verifyEmail(token)
      .then(async (res) => {
        await refreshUser(); // updates this tab (if logged in) and any other open tabs
        setState({ status: 'done', message: res.message, changed: res.changed });
      })
      .catch((err) => setState({ status: 'error', message: err.message }));
  }, [state.status, token, refreshUser]);

  return (
    <div className="flex min-h-screen flex-col">
      <div className="flex justify-end p-3">
        <ThemeToggle />
      </div>
      <div className="flex flex-1 items-start justify-center px-4 pb-16 pt-10 sm:items-center">
        <div className="card w-full max-w-sm p-6 text-center">
          {state.status === 'loading' && <LoadingState label="Confirming your email…" />}

          {state.status === 'done' && (
            <div className="space-y-4" role="status">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                <CheckIcon className="h-6 w-6" />
              </span>
              <h1 className="text-xl font-bold">{state.changed ? 'Email changed' : 'Email confirmed'}</h1>
              <p className="text-sm text-slate-600 dark:text-slate-300">{state.message}</p>
              {user ? (
                <Link to="/" className="btn-primary w-full">
                  Go to my counter
                </Link>
              ) : (
                <Link to="/login" className="btn-primary w-full">
                  Log in
                </Link>
              )}
            </div>
          )}

          {state.status === 'error' && (
            <div className="space-y-4" role="alert">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400">
                <AlertIcon className="h-6 w-6" />
              </span>
              <h1 className="text-xl font-bold">Couldn’t confirm your email</h1>
              <p className="text-sm text-slate-600 dark:text-slate-300">{state.message}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {user ? 'You can send a new link from Settings.' : 'Log in to send yourself a new link.'}
              </p>
              <Link to={user ? '/settings' : '/login'} className="btn-primary w-full">
                {user ? 'Go to Settings' : 'Log in'}
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
