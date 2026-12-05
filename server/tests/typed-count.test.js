/**
 * Typing a number instead of tapping: "add N" and "set today's total".
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { DailyCount } from '../src/models/DailyCount.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();

before(startDb);
after(stopDb);
beforeEach(clearDb);

async function setup() {
  const agent = request.agent(app);
  const post = (url) => agent.post(url).set('X-Requested-With', 'XMLHttpRequest');
  const reg = await post('/api/auth/register').send({ name: 'Tia', email: `tia${Math.random()}@example.com`, password: 'password123' });
  assert.equal(reg.status, 201);
  const id = (await agent.get('/api/counters')).body.counters[0].id;
  return { agent, post, id };
}

describe('add a typed amount', () => {
  test('adds on top of taps', async () => {
    const { agent, post, id } = await setup();
    await post(`/api/counters/${id}/increment`).send({ amount: 1 });
    const res = await post(`/api/counters/${id}/add`).send({ amount: 25 });
    assert.equal(res.status, 200);
    assert.equal(res.body.count, 26);
    assert.equal((await agent.get(`/api/counters/${id}/today`)).body.count, 26);
  });

  test('concurrent adds never lose counts and keep one record', async () => {
    const { agent, post, id } = await setup();
    await Promise.all(Array.from({ length: 10 }, () => post(`/api/counters/${id}/add`).send({ amount: 7 })));
    assert.equal((await agent.get(`/api/counters/${id}/today`)).body.count, 70);
    assert.equal(await DailyCount.countDocuments({ counterId: id }), 1);
  });

  test('rejects zero, negatives, decimals, text and huge numbers', async () => {
    const { post, id } = await setup();
    for (const amount of [0, -3, 2.5, '10', null, 1_000_001]) {
      const res = await post(`/api/counters/${id}/add`).send({ amount });
      assert.equal(res.status, 400, `amount ${JSON.stringify(amount)}`);
    }
  });

  test('daily total cannot exceed the cap', async () => {
    const { post, id } = await setup();
    await post(`/api/counters/${id}/set-today`).send({ count: 999_990 });
    const res = await post(`/api/counters/${id}/add`).send({ amount: 20 });
    assert.equal(res.status, 400);
  });
});

describe('set today’s total', () => {
  test('replaces the count and creates the day if needed', async () => {
    const { agent, post, id } = await setup();
    const first = await post(`/api/counters/${id}/set-today`).send({ count: 42 });
    assert.equal(first.status, 200);
    assert.equal(first.body.count, 42);

    await post(`/api/counters/${id}/increment`).send({ amount: 1 });
    const second = await post(`/api/counters/${id}/set-today`).send({ count: 10 });
    assert.equal(second.body.count, 10);
    assert.equal((await agent.get(`/api/counters/${id}/today`)).body.count, 10);
    assert.equal(await DailyCount.countDocuments({ counterId: id }), 1);

    const zero = await post(`/api/counters/${id}/set-today`).send({ count: 0 });
    assert.equal(zero.body.count, 0);
  });

  test('history and stats see the typed value', async () => {
    const { agent, post, id } = await setup();
    await post(`/api/counters/${id}/set-today`).send({ count: 150 });
    const hist = await agent.get(`/api/counters/${id}/history`);
    assert.equal(hist.body.days.at(-1).count, 150);
    const stats = await agent.get(`/api/counters/${id}/stats`);
    assert.equal(stats.body.today, 150);
  });

  test('rejects invalid values and other users’ counters', async () => {
    const { post, id } = await setup();
    for (const count of [-1, 3.3, 'abc', 1_000_001]) {
      assert.equal((await post(`/api/counters/${id}/set-today`).send({ count })).status, 400, `count ${count}`);
    }
    assert.equal((await post(`/api/counters/${id}/set-today`).send({})).status, 400);

    const other = await setup();
    assert.equal((await other.post(`/api/counters/${id}/set-today`).send({ count: 5 })).status, 404);
    assert.equal((await other.post(`/api/counters/${id}/add`).send({ amount: 5 })).status, 404);
  });
});
