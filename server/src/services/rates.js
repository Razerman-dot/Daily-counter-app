/**
 * Exchange rates (US dollar -> every other currency) for showing earnings in
 * the user's own currency.
 *
 * Source: ExchangeRate-API's free "open access" endpoint (no key, updated
 * about once a day, attribution required - the app shows a credit link).
 * We fetch at most once an hour and keep the last good copy, so the app keeps
 * working (with slightly older rates) if the source is briefly unavailable.
 */
import { HttpError } from '../utils/http.js';

const SOURCE_URL = process.env.RATES_URL || 'https://open.er-api.com/v6/latest/USD';
const CACHE_MS = 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 5 * 60 * 1000;

let cache = null; // { base, rates, updatedAt, nextUpdateAt, provider, fetchedAt }
let lastFailureAt = 0;
let inFlight = null;
let fetcher = (url, init) => fetch(url, init);

/** Tests replace the network call. */
export function setRatesFetcher(fn) {
  fetcher = fn;
  cache = null;
  lastFailureAt = 0;
  inFlight = null;
}

async function download() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetcher(SOURCE_URL, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`rates source answered ${res.status}`);
    const j = await res.json();
    if (j.result !== 'success' || !j.rates || typeof j.rates.USD !== 'number') throw new Error('unexpected rates format');
    const rates = {};
    for (const [code, value] of Object.entries(j.rates)) {
      if (/^[A-Z]{3}$/.test(code) && typeof value === 'number' && value > 0) rates[code] = value;
    }
    return {
      base: 'USD',
      rates,
      updatedAt: j.time_last_update_unix ? new Date(j.time_last_update_unix * 1000).toISOString() : null,
      nextUpdateAt: j.time_next_update_unix ? new Date(j.time_next_update_unix * 1000).toISOString() : null,
      provider: { name: 'ExchangeRate-API', url: 'https://www.exchangerate-api.com' },
      fetchedAt: Date.now(),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Current USD rates; throws 503 only if we have never managed to get any. */
export async function getRates() {
  const now = Date.now();
  const fresh = cache && now - cache.fetchedAt < CACHE_MS;
  const recentlyFailed = now - lastFailureAt < RETRY_AFTER_FAILURE_MS;
  if (fresh || (cache && recentlyFailed)) return { ...cache, stale: !fresh };

  if (!inFlight) {
    inFlight = download()
      .then((data) => {
        cache = data;
        return data;
      })
      .catch((err) => {
        lastFailureAt = Date.now();
        // eslint-disable-next-line no-console
        console.warn(`⚠️  Exchange rates unavailable: ${err.message}`);
        return null;
      })
      .finally(() => {
        inFlight = null;
      });
  }
  const data = await inFlight;
  if (data) return { ...data, stale: false };
  if (cache) return { ...cache, stale: true };
  throw new HttpError(503, 'Exchange rates are unavailable right now. Amounts are shown in US dollars.');
}
