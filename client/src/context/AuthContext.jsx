import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { authApi } from '../api/endpoints.js';

const AuthContext = createContext(null);

/** Lets every open tab of the app hear about logins/logouts in the others. */
function createAuthChannel() {
  try {
    return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('daily-counter-auth');
  } catch {
    return null;
  }
}

/**
 * Holds the logged-in user. On boot it asks the API "who am I?" using the
 * httpOnly cookie (JS never sees the token itself).
 *
 * status: 'loading' | 'ready' | 'error'  ('error' = server unreachable at boot)
 *
 * When the session ends (logout, expiry, password changed on another device):
 *  - the user is cleared, ProtectedRoute sends them to /login and remembers
 *    the page they were on, so logging in brings them straight back;
 *  - other open tabs are told, so they log out too.
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading');
  const channel = useRef(null);
  const userRef = useRef(null);
  userRef.current = user;

  const broadcast = useCallback((type) => {
    try {
      channel.current?.postMessage({ type });
    } catch {
      /* channel closed – nothing to tell */
    }
  }, []);

  const bootstrap = useCallback(async () => {
    setStatus('loading');
    try {
      setUser(await authApi.me());
      setStatus('ready');
    } catch (err) {
      setUser(null);
      // 401 just means "not logged in"; anything else is a real problem.
      setStatus(err.status === 401 ? 'ready' : 'error');
    }
  }, []);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // The API client fires this when any request comes back 401.
  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      // A fixed id means several failing requests produce a single toast.
      toast.error('You’ve been logged out. Please log in again.', { id: 'session-expired' });
    };
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, []);

  // Keep tabs in sync: log out here when another tab logs out, and pick up a
  // login from another tab without a page reload.
  useEffect(() => {
    const ch = createAuthChannel();
    channel.current = ch;
    if (!ch) return undefined;
    ch.onmessage = async ({ data }) => {
      if (data?.type === 'logout') {
        if (userRef.current) toast('You logged out in another tab.', { id: 'session-expired' });
        setUser(null);
      } else if (data?.type === 'login') {
        try {
          setUser(await authApi.me());
          setStatus('ready');
        } catch {
          /* ignore – this tab stays as it is */
        }
      }
    };
    return () => {
      channel.current = null;
      ch.close();
    };
  }, []);

  const login = useCallback(
    async (credentials) => {
      const u = await authApi.login(credentials);
      setUser(u);
      broadcast('login');
      return u;
    },
    [broadcast]
  );

  const register = useCallback(
    async (details) => {
      const u = await authApi.register(details);
      setUser(u);
      broadcast('login');
      return u;
    },
    [broadcast]
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
      broadcast('logout');
    }
  }, [broadcast]);

  /** Log out every device (this one too). */
  const logoutAll = useCallback(async () => {
    await authApi.logoutAll();
    setUser(null);
    broadcast('logout');
  }, [broadcast]);

  /** Change password; this device stays logged in, all others are logged out. */
  const changePassword = useCallback(async (currentPassword, newPassword) => {
    const u = await authApi.changePassword(currentPassword, newPassword);
    setUser(u);
    return u;
  }, []);

  /** Re-read the user from the server (e.g. after confirming an email). Never throws. */
  const refreshUser = useCallback(async () => {
    try {
      const u = await authApi.me();
      setUser(u);
      setStatus('ready');
      broadcast('login'); // other open tabs pick up the change too
      return u;
    } catch {
      return null;
    }
  }, [broadcast]);

  /** Ask for an email change; the server returns the user with `pendingEmail` set. */
  const changeEmail = useCallback(async (newEmail, password) => {
    const res = await authApi.changeEmail(newEmail, password);
    setUser(res.user);
    return res;
  }, []);

  const cancelEmailChange = useCallback(async () => {
    setUser(await authApi.cancelEmailChange());
  }, []);

  /** Permanently delete the account; every tab and device is logged out. */
  const deleteAccount = useCallback(
    async (password) => {
      await authApi.deleteAccount(password);
      setUser(null);
      broadcast('logout');
    },
    [broadcast]
  );

  /** After a successful password reset this browser's old session is gone too. */
  const clearSession = useCallback(() => {
    setUser(null);
    broadcast('logout');
  }, [broadcast]);

  const updateProfile = useCallback(async (changes) => {
    const u = await authApi.updateMe(changes);
    setUser(u);
    return u;
  }, []);

  const value = useMemo(
    () => ({
      user,
      status,
      login,
      register,
      logout,
      logoutAll,
      changePassword,
      clearSession,
      refreshUser,
      changeEmail,
      cancelEmailChange,
      deleteAccount,
      updateProfile,
      retry: bootstrap,
    }),
    [
      user,
      status,
      login,
      register,
      logout,
      logoutAll,
      changePassword,
      clearSession,
      refreshUser,
      changeEmail,
      cancelEmailChange,
      deleteAccount,
      updateProfile,
      bootstrap,
    ]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
