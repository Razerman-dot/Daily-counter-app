import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

/**
 * Exchange rates (1 USD -> other currencies), shared by every component and
 * fetched at most every 10 minutes. The server itself refreshes them hourly
 * from a source that updates about once a day.
 */
let cached = null; // { data, at }
let pending = null;
const MAX_AGE_MS = 10 * 60 * 1000;

function load() {
  if (cached && Date.now() - cached.at < MAX_AGE_MS) return Promise.resolve(cached.data);
  if (!pending) {
    pending = api
      .get('/rates')
      .then((r) => {
        cached = { data: r.data, at: Date.now() };
        return r.data;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}

/** { rates, updatedAt, provider, stale } or null while loading / unavailable. */
export function useRates(enabled = true) {
  const [data, setData] = useState(cached?.data ?? null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    load()
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, [enabled]);

  return { data, error };
}
