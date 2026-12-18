/**
 * Taps that are sent twice, the daily cap, rate changes and timezone moves.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { DailyCount } from '../src/models/DailyCount.js';
import { incrementDay } from '../src/services/countService.js';
import { addDays, todayInTz } from '../src/utils/date.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
before(startDb);
after(stopDb);
beforeEach(clearDb);

async function setup(extra = {}) {
  const agent = request.agent(app);
  const x = (m) => (url) => agent[m](url).set('X-Requested-With', 'XMLHttpRequest');
  const reg = await x('post')('/api/auth/register').send({ name: 'Ada', email: `r${Math.random()}@example.com`, password: 'password123', ...extra });
  const id = (await agent.get('/api/counters')).body.counters[0].id;
  return { get: (u) => agent.get(u), post: x('post'), patch: x('patch'), id, userId: reg.body.user.id };
}
const today = () => todayInTz('Africa/Lagos');

describe('sending a tap twice', () => {
  test('same opId counts once, even when both arrive together', async () => {
    const u = await setup();
    const tap = (body) => u.post(`/api/counters/${u.id}/increment`).send(body);
    const both = await Promise.all([tap({ amount: 1, opId: 'tap-00001' }), tap({ amount: 1, opId: 'tap-00001' })]);
    assert.deepEqual(both.map((r) => [r.status, r.body.applied, r.body.count]), [[200, true, 1], [200, true, 1]]);
    assert.equal((await tap({ amount: 1, opId: 'tap-00001', retry: true })).body.count, 1);
    assert.equal((await tap({ amount: 1, opId: 'tap-00002' })).body.count, 2);
    assert.equal((await tap({ amount: -1, opId: 'tap-00003' })).body.count, 1);
    const again = (await tap({ amount: -1, opId: 'tap-00003', retry: true })).body;
    assert.deepEqual([again.count, again.applied], [1, true]);
    assert.equal((await tap({ amount: 1, opId: 'bad id!' })).status, 400);
  });

  test('typed amounts too', async () => {
    const u = await setup();
    const add = () => u.post(`/api/counters/${u.id}/add`).send({ amount: 25, opId: 'add-00001', retry: true });
    await add();
    assert.equal((await add()).body.count, 25);
  });

  test('saved just before midnight, re-sent just after: not counted again', async () => {
    const u = await setup();
    const key = { userId: u.userId, counterId: u.id, amount: 1, opId: 'tap-midnight' };
    await incrementDay({ ...key, date: '2026-01-01' });
    assert.deepEqual(await incrementDay({ ...key, date: '2026-01-02', retry: true }), { date: '2026-01-02', count: 0, applied: true });
    assert.equal(await DailyCount.countDocuments({ counterId: u.id }), 1);
  });

  test('100 different taps at once on a new day all count', async () => {
    const u = await setup();
    await Promise.all(Array.from({ length: 100 }, (_, i) => incrementDay({ userId: u.userId, counterId: u.id, date: today(), amount: 1, opId: `burst-${1000 + i}` })));
    assert.equal((await u.get(`/api/counters/${u.id}/today`)).body.count, 100);
    assert.equal(await DailyCount.countDocuments({ counterId: u.id }), 1);
  });
});

test('taps stop at the daily cap, like typed numbers', async () => {
  const u = await setup();
  await u.post(`/api/counters/${u.id}/set-today`).send({ count: 999_999 });
  const tap = () => u.post(`/api/counters/${u.id}/increment`).send({ amount: 1 });
  assert.equal((await tap()).body.count, 1_000_000);
  const over = (await tap()).body;
  assert.deepEqual([over.count, over.applied], [1_000_000, false]);
});

test('days counted before any rate existed keep their earnings when the rate changes or is removed', async () => {
  const u = await setup();
  const old = addDays(today(), -3);
  await DailyCount.create({ userId: u.userId, counterId: u.id, date: old, count: 100 });
  await u.post(`/api/counters/${u.id}/set-today`).send({ count: 10 });
  const earned = async () => {
    const h = (await u.get(`/api/counters/${u.id}/history?from=${old}&to=${today()}`)).body.days;
    return [h[0].earnings, h.at(-1).earnings];
  };
  await u.patch(`/api/counters/${u.id}`).send({ rate: 0.07 });
  assert.deepEqual(await earned(), [7, 0.7]);
  await u.patch(`/api/counters/${u.id}`).send({ rate: 0.1 });
  assert.deepEqual(await earned(), [7, 1]);
  await u.patch(`/api/counters/${u.id}`).send({ rate: null });
  assert.deepEqual(await earned(), [7, 0]);
});

test('moving to a timezone further west keeps the all-time totals', async () => {
  const u = await setup({ timezone: 'Pacific/Kiritimati' });
  await u.patch(`/api/counters/${u.id}`).send({ rate: 0.1 });
  await u.post(`/api/counters/${u.id}/add`).send({ amount: 10 });
  await u.patch('/api/auth/me').send({ timezone: 'Pacific/Pago_Pago' });
  await u.post(`/api/counters/${u.id}/add`).send({ amount: 3 });
  const s = (await u.get(`/api/counters/${u.id}/stats`)).body;
  assert.deepEqual([s.today, s.allTime, s.earnings.allTime], [3, 13, 1.3]);
});
