import { useState } from 'react';
import toast from 'react-hot-toast';
import { authApi } from '../api/endpoints.js';
import { useAuth } from '../context/AuthContext.jsx';

/**
 * Gentle reminder for accounts whose email isn't confirmed yet.
 * Nothing is blocked – counting works either way. Can be hidden for this visit.
 */
export default function VerifyEmailBanner() {
  const { user } = useAuth();
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem('dc-hide-verify') === user?.email;
    } catch {
      return false;
    }
  });
  const [sending, setSending] = useState(false);

  if (!user || user.emailVerified || hidden) return null;

  const resend = async () => {
    setSending(true);
    try {
      const res = await authApi.resendVerification();
      toast.success(res.message, { duration: 5000 });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSending(false);
    }
  };

  const hide = () => {
    setHidden(true);
    try {
      sessionStorage.setItem('dc-hide-verify', user.email);
    } catch {
      /* private mode – hiding just won't persist */
    }
  };

  return (
    <div className="border-b border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200" role="status">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm">
        <span className="min-w-0 flex-1">
          Please confirm your email <strong className="break-all">{user.email}</strong> – check your inbox for our link.
        </span>
        <span className="flex items-center gap-1">
          <button type="button" className="rounded-lg px-2 py-1 font-semibold underline-offset-2 hover:underline disabled:opacity-60" onClick={resend} disabled={sending}>
            {sending ? 'Sending…' : 'Resend link'}
          </button>
          <button type="button" className="rounded-lg px-2 py-1 hover:underline" onClick={hide} aria-label="Hide this reminder">
            Later
          </button>
        </span>
      </div>
    </div>
  );
}
