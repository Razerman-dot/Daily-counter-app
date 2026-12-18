import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { countersApi } from '../api/endpoints.js';
import { todayIn } from '../lib/date.js';
import { newOpId, sendWithRetry } from '../lib/retry.js';

/** How often an open, visible page checks for counts added elsewhere. */
const REFRESH_MS = 20_000;
/** When a save takes longer than this, say so. */
const SLOW_SAVE_MS = 5_000;

/**
 * Today's count for one counter, with optimistic updates.
 *
 * How fast taps stay correct:
 *  - Every tap changes the on-screen number immediately and fires its own
 *    request. The server applies them atomically, so nothing is lost.
 *  - While requests are in flight we *don't* overwrite the number with server
 *    responses (they can arrive out of order and cause flicker). When the
 *    last one settles we adopt the server's value, which is authoritative.
 *  - A failed request rolls back exactly its own delta and shows a toast.
 *  - Responses that arrive after the user switched counters are ignored.
 *
 * Day rollover: every 30 s, on window focus, and whenever the tab becomes
 * visible again, we compare "today in the user's timezone" with the date on
 * screen and re-fetch when it changed – so the new day starts at 0 while
 * yesterday's total stays saved on the server.
 */
export function useTodayCount(counterId, timezone) {
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [error, setError] = useState(null);
  const [count, setCountState] = useState(0);
  const [date, setDate] = useState(null);

  const countRef = useRef(0); // always-current count (taps can outpace renders)
  const dateRef = useRef(null);
  const pending = useRef(0); // requests in flight
  const serverCount = useRef(null); // last value the server reported
  const generation = useRef(0); // bumps when the counter changes
  const changes = useRef(0); // bumps on every tap, so older answers are ignored
  const needsSync = useRef(false); // replies overlapped or failed: ask the server

  const setCount = useCallback((value) => {
    countRef.current = value;
    setCountState(value);
  }, []);

  const adoptDay = useCallback(
    (res) => {
      dateRef.current = res.date;
      serverCount.current = res.count;
      setDate(res.date);
      setCount(res.count);
    },
    [setCount]
  );

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!counterId) return;
      const gen = generation.current;
      const changesBefore = changes.current;
      if (!silent) {
        setStatus('loading');
        setError(null);
      }
      try {
        const res = await countersApi.today(counterId);
        if (gen !== generation.current) return; // counter switched meanwhile
        // Something was tapped since we asked: this answer may be out of date.
        const outdated = pending.current > 0 || changesBefore !== changes.current;
        if (outdated && res.date === dateRef.current) return;
        needsSync.current = false;
        adoptDay(res);
        setStatus('ready');
      } catch (err) {
        if (gen !== generation.current || silent) return;
        setError(err);
        setStatus('error');
      }
    },
    [counterId, adoptDay]
  );

  // Fresh state whenever the selected counter changes.
  useEffect(() => {
    generation.current += 1;
    pending.current = 0;
    needsSync.current = false;
    toast.dismiss('slow-save');
    serverCount.current = null;
    dateRef.current = null;
    load();
  }, [load]);

  // Detect the start of a new day in the user's timezone.
  useEffect(() => {
    if (!timezone) return undefined;
    // While the page is visible, keep up with counts added elsewhere (floating
    // button, Chrome extension, another device) and with the day changing.
    const refresh = () => {
      if (document.visibilityState !== 'visible' || !dateRef.current) return;
      const newDay = todayIn(timezone) !== dateRef.current;
      if (newDay || pending.current === 0) load({ silent: true });
    };
    const id = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [timezone, load]);

  /** Run one optimistic mutation. `optimistic` returns the rollback value. */
  const mutate = useCallback(
    async (request, applyOptimistic, rollback, errorText) => {
      const gen = generation.current;
      applyOptimistic();
      changes.current += 1;
      // Overlapping replies can arrive in any order, so the last one to arrive
      // isn't necessarily the latest count. Ask the server once all are done.
      if (pending.current > 0) needsSync.current = true;
      pending.current += 1;
      const slow = setTimeout(() => toast.loading('Still saving…', { id: 'slow-save' }), SLOW_SAVE_MS);
      const finish = () => {
        pending.current -= 1;
        if (pending.current === 0) toast.dismiss('slow-save');
      };
      try {
        const res = await request();
        if (gen !== generation.current) return true;
        finish();
        if (res.date !== dateRef.current) {
          // The day rolled over between taps; the server counted on the new day.
          adoptDay(res);
          toast('A new day has started – counting from today.', { icon: '🌅', id: 'new-day' });
        } else {
          serverCount.current = res.count;
          if (pending.current === 0) {
            if (needsSync.current) load({ silent: true });
            else setCount(res.count);
          }
        }
        return true;
      } catch (err) {
        if (gen !== generation.current) return false;
        finish();
        rollback();
        needsSync.current = true;
        if (pending.current === 0) load({ silent: true });
        toast.error(err.message || errorText, { id: 'count-error' });
        return false;
      } finally {
        clearTimeout(slow);
      }
    },
    [adoptDay, setCount, load]
  );

  const change = useCallback(
    (amount) => {
      if (!counterId || status !== 'ready') return;
      if (amount < 0 && countRef.current <= 0) return; // never below 0
      navigator.vibrate?.(8);
      const opId = newOpId();
      return mutate(
        () => sendWithRetry((retry) => countersApi.increment(counterId, amount, { opId, retry })),
        () => setCount(countRef.current + amount),
        () => setCount(Math.max(0, countRef.current - amount)),
        'Couldn’t save that tap'
      );
    },
    [counterId, status, mutate, setCount]
  );

  const reset = useCallback(() => {
    if (!counterId || status !== 'ready') return Promise.resolve(false);
    const previous = countRef.current;
    return mutate(
      () => countersApi.resetToday(counterId),
      () => setCount(0),
      () => setCount(previous),
      'Couldn’t reset today'
    );
  }, [counterId, status, mutate, setCount]);

  /** Add a typed number in one go (e.g. +25). Resolves true when saved. */
  const addAmount = useCallback(
    (amount) => {
      if (!counterId || status !== 'ready' || !Number.isInteger(amount) || amount < 1) return Promise.resolve(false);
      const opId = newOpId();
      return mutate(
        () => sendWithRetry((retry) => countersApi.add(counterId, amount, { opId, retry })),
        () => setCount(countRef.current + amount),
        () => setCount(Math.max(0, countRef.current - amount)),
        'Couldn’t add that number'
      );
    },
    [counterId, status, mutate, setCount]
  );

  /** Replace today's total with a typed number. Resolves true when saved. */
  const setTotal = useCallback(
    (value) => {
      if (!counterId || status !== 'ready' || !Number.isInteger(value) || value < 0) return Promise.resolve(false);
      const previous = countRef.current;
      return mutate(
        () => countersApi.setToday(counterId, value),
        () => setCount(value),
        () => setCount(previous),
        'Couldn’t save today’s total'
      );
    },
    [counterId, status, mutate, setCount]
  );

  const increment = useCallback(() => change(1), [change]);
  const decrement = useCallback(() => change(-1), [change]);

  return { status, error, count, date, increment, decrement, addAmount, setTotal, reset, reload: load };
}
