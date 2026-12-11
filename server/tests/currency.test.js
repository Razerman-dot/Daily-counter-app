/**
 * Exchange rates + the user's display currency. The network is never used:
 * the rates source is replaced with a fake.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { setRatesFetcher } from '../src/services/rates.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const SAMPLE = {
  result: 'success',
  time_last_update_unix: 1765411351,
  time_next_update_unix: 1765497661,
  rates: { USD: 1, NGN: 1376.98, EUR: 0.925, GBP: 0.771 },
};

let calls = 0;
const ok = () => {
  calls++;
  return Promise.resolve({ ok: true, status: 200, json: async () => SAMPLE });
};
const down = () => {
  calls++;
  return Promise.reject(new Error('network down'));
};

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  calls = 0;
  setRatesFetcher(ok);
});

async function signup() {
  const agent = request.agent(app);
  const x = (m) => (url) => agent[m](url).set('X-Requested-With', 'XMLHttpRequest');
  const r = await x('post')('/api/auth/register').send({ name: 'Ada', email: `c${Math.random()}@example.com`, password: 'password123' });
  assert.equal(r.status, 201);
  return { agent, get: (u) => agent.get(u), patch: x('patch'), user: r.body.user };
}

describe('exchange rates', () => {
  test('GET /api/rates returns USD-based rates with source and update time', async () => {
    const u = await signup();
    const r = await u.get('/api/rates');
    assert.equal(r.status, 200);
    assert.equal(r.body.base, 'USD');
    assert.equal(r.body.rates.NGN, 1376.98);
    assert.equal(r.body.provider.name, 'ExchangeRate-API');
    assert.ok(r.body.updatedAt);
    assert.equal(r.body.stale, false);
  });

  test('cached: many requests, one download', async () => {
    const u = await signup();
    await Promise.all(Array.from({ length: 5 }, () => u.get('/api/rates')));
    await u.get('/api/rates');
    assert.equal(calls, 1);
  });

  test('requires login', async () => {
    assert.equal((await request(app).get('/api/rates')).status, 401);
  });

  test('source down with nothing cached -> clear 503 message', async () => {
    const u = await signup();
    setRatesFetcher(down);
    const r = await u.get('/api/rates');
    assert.equal(r.status, 503);
    assert.match(r.body.error, /US dollars/);
  });
});

describe('display currency', () => {
  test('defaults to USD; can be set to NGN; shows on /me', async () => {
    const u = await signup();
    assert.equal(u.user.currency, 'USD');
    const r = await u.patch('/api/auth/me').send({ currency: 'ngn' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.user.currency, 'NGN');
    assert.equal((await u.get('/api/auth/me')).body.user.currency, 'NGN');
  });

  test('unknown or malformed currencies are rejected', async () => {
    const u = await signup();
    assert.equal((await u.patch('/api/auth/me').send({ currency: 'XYZ' })).status, 400);
    assert.equal((await u.patch('/api/auth/me').send({ currency: 'naira' })).status, 400);
  });

  test('if the rates source is down you can still choose a currency', async () => {
    const u = await signup();
    setRatesFetcher(down);
    const r = await u.patch('/api/auth/me').send({ currency: 'EUR' });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.currency, 'EUR');
  });
});
