import { describe, expect, test } from 'vitest';
import { newOpId, sendWithRetry } from '../../lib/retry.js';

const wait = async () => {};
const fail = (status) => Object.assign(new Error('x'), { status });

describe('re-sending taps', () => {
  test('ids are unique and accepted by the API', () => {
    const ids = Array.from({ length: 500 }, newOpId);
    expect(new Set(ids).size).toBe(500);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{8,40}$/);
  });

  test('retries lost replies and a sleeping server, marking repeats', async () => {
    const seen = [];
    const replies = [fail(undefined), fail(503), { count: 5 }];
    const r = await sendWithRetry(async (retry) => {
      seen.push(retry);
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return next;
    }, { wait });
    expect(r.count).toBe(5);
    expect(seen).toEqual([false, true, true]);
  });

  test('does not retry real refusals, and gives up eventually', async () => {
    let n = 0;
    await expect(sendWithRetry(async () => { n += 1; throw fail(400); }, { wait })).rejects.toThrow();
    expect(n).toBe(1);
    n = 0;
    await expect(sendWithRetry(async () => { n += 1; throw fail(503); }, { wait, delays: [1, 1] })).rejects.toThrow();
    expect(n).toBe(3);
  });
});
