/**
 * Re-sending a tap whose reply never came.
 *
 * Each tap gets an id. The server remembers recent ids, so if a tap was saved
 * but the reply was lost, sending it again does not count it twice.
 */
export function newOpId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** No answer, or the host says the API is down / still starting. */
export const isTemporary = (err) => !err?.status || [502, 503, 504].includes(err.status);

const DELAYS_MS = [1000, 3000, 6000, 12000];
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Calls send(isRetry) until it is answered, or the retries run out. */
export async function sendWithRetry(send, { delays = DELAYS_MS, wait = sleep } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await send(attempt > 0);
    } catch (err) {
      if (!isTemporary(err) || attempt >= delays.length) throw err;
      await wait(delays[attempt]);
    }
  }
}
