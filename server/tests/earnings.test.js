/**
 * Pay rate per counter ($ per count) and earnings.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { DailyCount } from '../src/models/DailyCount.js';
import { computeEarnings, toCents } from '../src/utils/money.js';
import { addDays, todayInTz } from '../src/utils/date.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();

before(startDb);
after(stopDb);
beforeEach(clearDb);

async function setup() {
  const agent = request.agent(app);
  const x = (m) => (url) => agent[m](url).set('X-Requested-With', 'XMLHttpRequest');
  const reg = await x('post')('/api/auth/register').send({ name: 'Ada', email: `a${Math.random()}@example.com`, password: 'password123' });
  assert.equal(reg.status, 201);
  const counters = (await agent.get('/api/counters')).body.counters;
  return { agent, get: (u) => agent.get(u), post: x('post'), patch: x('patch'), id: counters[0].id, userId: reg.body.user.id };
}

describe('money maths', () => {
  test('whole cents, no floating-point drift', () => {
    assert.equal(toCents(48, 0.07), 336);
    assert.equal(toCents(3, 0.1), 30);
    assert.equal(toCents(0, 0.07), 0);
    assert.equal(toCents(10, null), 0);
  });

  test('computeEarnings uses each day’s own rate, else the counter’s', () => {
    const days = [
      { date: '2024-06-03', count: 10, rate: 0.05 }, // Monday, old rate
      { date: '2024-06-04', count: 10 }, // no stamp -> counter rate 0.07
      { date: '2024-06-05', count: 20, rate: 0.07 },
    ];
    const e = computeEarnings(days, '2024-06-05', 0.07);
    assert.equal(e.today, 1.4);
    assert.equal(e.week, 2.6); // $0.50 + $0.70 + $1.40 – exact, unlike 0.5 + 0.7 + 1.4 in floating point
    assert.equal(e.allTime, 2.6);
    assert.equal(e.dailyAverage, 0.87); // 260 cents / 3 days
    assert.deepEqual(e.bestDay, { date: '2024-06-05', amount: 1.4 });
  });
});

describe('setting a rate', () => {
  test('rate can be set, changed and removed; bad values rejected', async () => {
    const u = await setup();
    let r = await u.patch(`/api/counters/${u.id}`).send({ rate: 0.07 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.counter.rate, 0.07);
    assert.equal((await u.get('/api/counters')).body.counters[0].rate, 0.07);

    for (const bad of [-1, 'abc', 0.00001, 20000]) {
      assert.equal((await u.patch(`/api/counters/${u.id}`).send({ rate: bad })).status, 400, `rate ${bad}`);
    }
    r = await u.patch(`/api/counters/${u.id}`).send({ rate: null });
    assert.equal(r.body.counter.rate, null);
    // Renaming alone still works and doesn't touch the rate.
    r = await u.patch(`/api/counters/${u.id}`).send({ name: 'Applications' });
    assert.equal(r.body.counter.name, 'Applications');
    assert.equal((await u.patch(`/api/counters/${u.id}`).send({})).status, 400);
  });

  test('a new counter can be created with a rate', async () => {
    const u = await setup();
    const r = await u.post('/api/counters').send({ name: 'Applications', rate: 0.07 });
    assert.equal(r.status, 201);
    assert.equal(r.body.counter.rate, 0.07);
    assert.equal(r.body.counter.todayEarnings, 0);
  });
});

describe('earnings', () => {
  test('today: 48 applications at $0.07 = $3.36 everywhere', async () => {
    const u = await setup();
    await u.patch(`/api/counters/${u.id}`).send({ rate: 0.07 });
    const typed = await u.post(`/api/counters/${u.id}/set-today`).send({ count: 47 });
    assert.equal(typed.body.earnings, 3.29);
    const tap = await u.post(`/api/counters/${u.id}/increment`).send({ amount: 1 });
    assert.equal(tap.body.earnings, 3.36);

    assert.equal((await u.get(`/api/counters/${u.id}/today`)).body.earnings, 3.36);
    assert.equal((await u.get('/api/counters')).body.counters[0].todayEarnings, 3.36);
    const stats = (await u.get(`/api/counters/${u.id}/stats`)).body;
    assert.equal(stats.earnings.today, 3.36);
    assert.equal(stats.earnings.allTime, 3.36);
    assert.equal(stats.earnings.rate, 0.07);
    const hist = (await u.get(`/api/counters/${u.id}/history`)).body;
    assert.equal(hist.days.at(-1).earnings, 3.36);
    assert.equal(hist.totalEarnings, 3.36);
    assert.equal(hist.rate, 0.07);
  });

  test('changing the rate applies from today and does NOT rewrite past days', async () => {
    const u = await setup();
    await u.patch(`/api/counters/${u.id}`).send({ rate: 0.07 });
    const today = todayInTz('Africa/Lagos');
    const yesterday = addDays(today, -1);
    // Yesterday: 100 counted at $0.07.
    await DailyCount.create({ userId: u.userId, counterId: u.id, date: yesterday, count: 100, rate: 0.07 });
    await u.post(`/api/counters/${u.id}/set-today`).send({ count: 10 });

    await u.patch(`/api/counters/${u.id}`).send({ rate: 0.1 });
    const hist = (await u.get(`/api/counters/${u.id}/history?from=${yesterday}&to=${today}`)).body;
    assert.deepEqual(
      hist.days.map((d) => [d.count, d.rate, d.earnings]),
      [
        [100, 0.07, 7],
        [10, 0.1, 1],
      ]
    );
    assert.equal(hist.totalEarnings, 8);
  });

  test('days counted before any rate existed use the counter’s rate', async () => {
    const u = await setup();
    const yesterday = addDays(todayInTz('Africa/Lagos'), -1);
    await DailyCount.create({ userId: u.userId, counterId: u.id, date: yesterday, count: 50 });
    await u.patch(`/api/counters/${u.id}`).send({ rate: 0.07 });
    const hist = (await u.get(`/api/counters/${u.id}/history?from=${yesterday}&to=${yesterday}`)).body;
    assert.equal(hist.days[0].earnings, 3.5);
  });

  test('no rate set: earnings are 0 and rate is null (nothing breaks)', async () => {
    const u = await setup();
    await u.post(`/api/counters/${u.id}/increment`).send({ amount: 1 });
    const stats = (await u.get(`/api/counters/${u.id}/stats`)).body;
    assert.equal(stats.earnings.rate, null);
    assert.equal(stats.earnings.allTime, 0);
    assert.equal((await u.get(`/api/counters/${u.id}/today`)).body.earnings, 0);
  });

  test('CSV export includes rate and earnings', async () => {
    const u = await setup();
    await u.patch(`/api/counters/${u.id}`).send({ rate: 0.07 });
    await u.post(`/api/counters/${u.id}/set-today`).send({ count: 48 });
    const csv = (await u.get(`/api/counters/${u.id}/export.csv`)).text;
    assert.match(csv, /date,count,counter,rate_usd,earnings_usd/);
    assert.match(csv, /,48,My counter,0\.07,3\.36/);
  });

  test('counting with a key (extension / floating button) records the rate too', async () => {
    const u = await setup();
    await u.patch(`/api/counters/${u.id}`).send({ rate: 0.07 });
    const key = (await u.post(`/api/counters/${u.id}/key`)).body.key;
    const r = await request(app).post('/api/hook/count').set('Authorization', `Bearer ${key}`).send({});
    assert.equal(r.body.count, 1);
    assert.equal(r.body.rate, 0.07);
    assert.equal(r.body.earnings, 0.07);
    const day = await DailyCount.findOne({ counterId: u.id });
    assert.equal(day.rate, 0.07);
  });
});
