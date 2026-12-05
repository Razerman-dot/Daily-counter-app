/**
 * Counting keys: lets the Chrome extension (or any app) count without logging in.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { Counter } from '../src/models/Counter.js';
import { DailyCount } from '../src/models/DailyCount.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();

before(startDb);
after(stopDb);
beforeEach(clearDb);

/** Register a user; returns helpers plus their first counter's id. */
async function setup(email = `u${Math.random()}@example.com`) {
  const agent = request.agent(app);
  const x = (m) => (url) => agent[m](url).set('X-Requested-With', 'XMLHttpRequest');
  const res = await x('post')('/api/auth/register').send({ name: 'Ola', email, password: 'password123' });
  assert.equal(res.status, 201);
  const id = (await agent.get('/api/counters')).body.counters[0].id;
  return { agent, get: (u) => agent.get(u), post: x('post'), del: x('delete'), id };
}

/** A bare client with no cookies and no CSRF header – like the extension. */
const hook = {
  count: (key, body) => {
    const r = request(app).post('/api/hook/count');
    if (key) r.set('Authorization', `Bearer ${key}`);
    return r.send(body);
  },
  status: (key) => request(app).get('/api/hook/status').set('Authorization', `Bearer ${key}`),
};

describe('managing counting keys', () => {
  test('create returns the key once; only a hash is stored; list shows it exists', async () => {
    const u = await setup();
    const res = await u.post(`/api/counters/${u.id}/key`);
    assert.equal(res.status, 201);
    assert.match(res.body.key, /^dck_[A-Za-z0-9_-]{32}$/);
    assert.ok(res.body.counter.key.createdAt);

    const stored = await Counter.findById(u.id).select('+keyHash');
    assert.ok(stored.keyHash);
    assert.notEqual(stored.keyHash, res.body.key);

    const list = await u.get('/api/counters');
    assert.ok(list.body.counters[0].key);
    assert.equal(JSON.stringify(list.body).includes(res.body.key), false, 'key never shown again');
  });

  test('replacing a key turns the old one off; revoking turns it off entirely', async () => {
    const u = await setup();
    const first = (await u.post(`/api/counters/${u.id}/key`)).body.key;
    const second = (await u.post(`/api/counters/${u.id}/key`)).body.key;
    assert.equal((await hook.count(first)).status, 401);
    assert.equal((await hook.count(second)).status, 200);

    const off = await u.del(`/api/counters/${u.id}/key`);
    assert.equal(off.status, 200);
    assert.equal(off.body.counter.key, null);
    assert.equal((await hook.count(second)).status, 401);
  });

  test('only the owner can create or revoke a key', async () => {
    const owner = await setup();
    const other = await setup();
    assert.equal((await other.post(`/api/counters/${owner.id}/key`)).status, 404);
    assert.equal((await other.del(`/api/counters/${owner.id}/key`)).status, 404);
    assert.equal((await request(app).post(`/api/counters/${owner.id}/key`).set('X-Requested-With', 'XMLHttpRequest')).status, 401);
  });
});

describe('counting with a key', () => {
  test('+1 by default, -1 to undo, never below 0; no cookie or CSRF header needed', async () => {
    const u = await setup();
    const key = (await u.post(`/api/counters/${u.id}/key`)).body.key;

    const a = await hook.count(key);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.count, 1);
    assert.equal(a.body.counter, 'My counter');
    assert.equal((await hook.count(key, { amount: 1 })).body.count, 2);
    assert.equal((await hook.count(key, { amount: -1 })).body.count, 1);
    await hook.count(key, { amount: -1 });
    const floor = await hook.count(key, { amount: -1 });
    assert.equal(floor.body.count, 0);
    assert.equal(floor.body.applied, false);

    assert.equal((await hook.count(key, { amount: 5 })).status, 400);
  });

  test('counts land on the same day record the app shows', async () => {
    const u = await setup();
    const key = (await u.post(`/api/counters/${u.id}/key`)).body.key;
    await u.post(`/api/counters/${u.id}/increment`).send({ amount: 1 });
    await Promise.all(Array.from({ length: 10 }, () => hook.count(key)));
    const today = await u.get(`/api/counters/${u.id}/today`);
    assert.equal(today.body.count, 11);
    assert.equal(await DailyCount.countDocuments({ counterId: u.id }), 1);

    const st = await hook.status(key);
    assert.equal(st.status, 200);
    assert.equal(st.body.count, 11);
    assert.equal(st.body.date, today.body.date);
  });

  test('a key only affects its own counter', async () => {
    const u = await setup();
    const second = (await u.post('/api/counters').send({ name: 'Applications' })).body.counter.id;
    const key = (await u.post(`/api/counters/${second}/key`)).body.key;
    await hook.count(key);
    assert.equal((await u.get(`/api/counters/${u.id}/today`)).body.count, 0);
    assert.equal((await u.get(`/api/counters/${second}/today`)).body.count, 1);
  });

  test('a key cannot be used for anything else', async () => {
    const u = await setup();
    const key = (await u.post(`/api/counters/${u.id}/key`)).body.key;
    const asBearer = (r) => r.set('Authorization', `Bearer ${key}`).set('X-Requested-With', 'XMLHttpRequest');
    assert.equal((await asBearer(request(app).get('/api/auth/me'))).status, 401);
    assert.equal((await asBearer(request(app).get('/api/counters'))).status, 401);
    assert.equal((await asBearer(request(app).get(`/api/counters/${u.id}/history`))).status, 401);
  });

  test('missing, malformed and unknown keys are rejected', async () => {
    assert.equal((await hook.count(null)).status, 401);
    assert.equal((await hook.count('not-a-key')).status, 401);
    assert.equal((await hook.count(`dck_${'A'.repeat(32)}`)).status, 401);
  });

  test('deleting the counter kills the key', async () => {
    const u = await setup();
    const key = (await u.post(`/api/counters/${u.id}/key`)).body.key;
    await u.del(`/api/counters/${u.id}`);
    assert.equal((await hook.count(key)).status, 401);
  });

  test('last-used time is recorded', async () => {
    const u = await setup();
    const key = (await u.post(`/api/counters/${u.id}/key`)).body.key;
    await hook.count(key);
    await new Promise((r) => setTimeout(r, 50));
    const c = await Counter.findById(u.id);
    assert.ok(c.keyLastUsedAt);
  });
});
