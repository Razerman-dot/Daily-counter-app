/** Excel export, "download my data"/restore, and the encrypted full backup. */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { strFromU8, unzipSync } from 'fflate';
import { createApp } from '../src/app.js';
import { DailyCount } from '../src/models/DailyCount.js';
import { User } from '../src/models/User.js';
import { setRatesFetcher } from '../src/services/rates.js';
import { open, readDatabase, restoreInto, seal, totalsOf } from '../scripts/backup-lib.js';
import { addDays, todayInTz } from '../src/utils/date.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  setRatesFetcher(async () => ({ ok: true, json: async () => ({ result: 'success', rates: { USD: 1, NGN: 1400 } }) }));
});
const today = () => todayInTz('Africa/Lagos');

async function signup() {
  const agent = request.agent(app);
  const x = (m) => (url) => agent[m](url).set('X-Requested-With', 'XMLHttpRequest');
  const email = `b${Math.random()}@example.com`;
  const reg = await x('post')('/api/auth/register').send({ name: 'Ada', email, password: 'password123' });
  const u = { email, get: (p) => agent.get(p), post: x('post'), patch: x('patch'), del: x('delete'), userId: reg.body.user.id };
  u.counters = async () => (await u.get('/api/counters')).body.counters;
  u.id = (await u.counters())[0].id;
  u.day = (id, date, count, rate) => DailyCount.create({ userId: u.userId, counterId: id, date, count, ...(rate ? { rate } : {}) });
  u.restore = (file, dry) => u.post(`/api/backup/restore${dry ? '?dryRun=1' : ''}`).send(file);
  return u;
}

describe('Excel export', () => {
  const open = async (u) => {
    const r = await u.get(`/api/counters/${u.id}/export.xlsx`).buffer().parse((res, cb) => {
      const parts = [];
      res.on('data', (c) => parts.push(c)).on('end', () => cb(null, Buffer.concat(parts)));
    });
    assert.equal(r.status, 200);
    const files = unzipSync(new Uint8Array(r.body));
    return { r, text: Object.entries(files).filter(([n]) => n.endsWith('.xml')).map(([, b]) => strFromU8(b)).join('\n') };
  };

  test('dates, totals, weeks and the user’s currency', async () => {
    const u = await signup();
    await u.patch('/api/auth/me').send({ currency: 'NGN' });
    await u.patch(`/api/counters/${u.id}`).send({ rate: 0.07, name: 'Applications & <more>' });
    await u.day(u.id, '2026-12-07', 48, 0.07);
    await u.day(u.id, '2026-12-14', 100, 0.07);
    const { r, text } = await open(u);
    assert.match(r.headers['content-disposition'], /applications-more-.*\.xlsx/);
    for (const s of ['Earned (US$)', 'Earned (NGN)', 'Week from (Monday)', 'Total', '3.36', '4704', '10.36', 'Applications &amp; &lt;more&gt;']) assert.ok(text.includes(s), s);
    assert.ok(!text.includes('rate_usd'));
  });

  test('no pay rate: no money columns; empty history still opens; private', async () => {
    const u = await signup();
    const { text } = await open(u);
    assert.ok(!text.includes('Earned'));
    const other = await signup();
    assert.equal((await other.get(`/api/counters/${u.id}/export.xlsx`)).status, 404);
  });
});

describe('download and restore my data', () => {
  test('lost days and a deleted counter come back, with the same earnings', async () => {
    const u = await signup();
    const b = (await u.post('/api/counters').send({ name: 'Bids', rate: 0.1 })).body.counter.id;
    await u.patch(`/api/counters/${u.id}`).send({ rate: 0.07 });
    for (let i = 1; i <= 5; i++) await u.day(u.id, addDays(today(), -i), 10 * i, 0.07);
    await u.day(b, addDays(today(), -2), 7);
    const file = (await u.get('/api/backup')).body;
    const text = JSON.stringify(file);
    assert.ok(!text.includes(u.email) && !/password|hash/i.test(text));

    await u.del(`/api/counters/${b}`);
    await DailyCount.deleteMany({ counterId: u.id, date: { $lt: addDays(today(), -2) } });
    const want = { counters: 2, countersAdded: 1, daysAdded: 4, daysRaised: 0, daysUnchanged: 2 };
    assert.deepEqual((await u.restore(file, true)).body, want);
    assert.equal(await DailyCount.countDocuments({ userId: u.userId }), 2, 'a preview saves nothing');
    assert.deepEqual((await u.restore(file)).body, want);
    const after = await u.counters();
    const stats = async (id) => (await u.get(`/api/counters/${id}/stats`)).body;
    assert.equal((await stats(u.id)).allTime, 150);
    assert.equal((await stats(u.id)).earnings.allTime, 10.5);
    assert.equal((await stats(after.find((c) => c.name === 'Bids').id)).earnings.allTime, 0.7);
    assert.equal((await u.restore(file)).body.daysAdded, 0, 'restoring twice changes nothing');
  });

  test('never lowers or deletes a count', async () => {
    const u = await signup();
    await u.day(u.id, addDays(today(), -1), 20);
    await u.post(`/api/counters/${u.id}/set-today`).send({ count: 5 });
    const file = (await u.get('/api/backup')).body;
    await u.post(`/api/counters/${u.id}/set-today`).send({ count: 9 });
    await DailyCount.updateOne({ counterId: u.id, date: addDays(today(), -1) }, { count: 3 });
    await u.day(u.id, addDays(today(), -9), 44);
    const r = (await u.restore(file)).body;
    assert.deepEqual([r.daysAdded, r.daysRaised, r.daysUnchanged], [0, 1, 1]);
    assert.equal((await u.get(`/api/counters/${u.id}/stats`)).body.allTime, 9 + 20 + 44);
  });

  test('works on a brand new account and cannot touch someone else’s', async () => {
    const a = await signup();
    await a.patch(`/api/counters/${a.id}`).send({ rate: 0.07 });
    await a.day(a.id, addDays(today(), -1), 20);
    const file = (await a.get('/api/backup')).body;
    const b = await signup();
    assert.equal((await b.restore(file)).body.daysAdded, 1);
    const c = (await b.counters())[0];
    assert.deepEqual([(await b.counters()).length, c.name, c.rate], [1, 'My counter', 0.07]);
    assert.equal((await a.get(`/api/counters/${a.id}/stats`)).body.allTime, 20);
  });

  test('damaged, foreign or oversized files are refused; big valid ones work', async () => {
    const u = await signup();
    const good = (await u.get('/api/backup')).body;
    const withDay = (d) => ({ ...good, counters: [{ name: 'X', rate: null, days: [d] }] });
    for (const f of [{}, { app: 'x' }, { ...good, version: 2 }, withDay({ date: '2026-02-30', count: 1 }), withDay({ date: '2026-01-01', count: -1 }), withDay({ date: '2026-01-01', count: 1.5 }), withDay({ date: '2026-01-01', count: { $gt: 1 } }), withDay({ date: '2099-01-01', count: 1 }), withDay(null), { ...good, counters: Array(26).fill({ name: 'x', days: [] }) }]) {
      assert.equal((await u.restore(f)).status, 400);
    }
    assert.equal((await u.counters()).length, 1);
    const days = Array.from({ length: 3000 }, (_, i) => ({ date: addDays('2017-01-01', i), count: 5, rate: 0.07 }));
    assert.equal((await u.restore({ ...good, counters: [{ name: 'Long', rate: 0.07, days }] })).body.daysAdded, 3000);
    assert.equal((await request(app).post('/api/backup/restore').set('X-Requested-With', 'XMLHttpRequest').send(good)).status, 401);
    assert.equal((await request(app).get('/api/backup')).status, 401);
    assert.equal((await u.post('/api/counters').send({ name: 'x'.repeat(20000) })).status, 413, 'other routes keep the small limit');
  });
});

describe('encrypted full backup', () => {
  const PASSWORD = 'a long backup password';

  test('backup, wipe, restore: same data, and people can log in again', async () => {
    const u = await signup();
    const key = (await u.post(`/api/counters/${u.id}/key`)).body.key;
    await u.post(`/api/counters/${u.id}/increment`).send({ amount: 1, opId: 'tap-000001' });
    await u.post('/api/auth/forgot-password').send({ email: u.email });
    const db = mongoose.connection.db;
    const before = await readDatabase(db);
    const file = await seal(before, PASSWORD);
    assert.ok(!file.includes(Buffer.from(u.email)), 'emails are not readable in the file');
    const opened = await open(file, PASSWORD);
    assert.deepEqual(opened.docs, before);
    assert.ok(opened.docs.users[0].passwordHash && !opened.docs.users[0].resetTokens && !opened.docs.dailycounts[0].ops);

    await assert.rejects(restoreInto(db, opened.docs), /already has users/);
    await clearDb();
    await restoreInto(db, opened.docs);
    assert.deepEqual(totalsOf(await readDatabase(db)), opened.totals);
    const login = await request(app).post('/api/auth/login').set('X-Requested-With', 'XMLHttpRequest').send({ email: u.email, password: 'password123' });
    assert.equal(login.status, 200);
    assert.equal((await request(app).post('/api/hook/count').set('Authorization', `Bearer ${key}`).send({})).body.count, 2);
  });

  test('missing-only adds back what is gone and leaves newer data alone', async () => {
    const a = await signup();
    const b = await signup();
    await a.post(`/api/counters/${a.id}/set-today`).send({ count: 5 });
    const db = mongoose.connection.db;
    const { docs } = await open(await seal(await readDatabase(db), PASSWORD), PASSWORD);
    await a.post(`/api/counters/${a.id}/set-today`).send({ count: 8 });
    await User.deleteOne({ _id: b.userId });
    assert.deepEqual(await restoreInto(db, docs, { missingOnly: true }), { users: 1, counters: 0, dailycounts: 0 });
    assert.equal((await a.get(`/api/counters/${a.id}/today`)).body.count, 8);
  });

  test('wrong password, changed bytes and cut-off files do not open', async () => {
    await signup();
    const file = await seal(await readDatabase(mongoose.connection.db), PASSWORD);
    await assert.rejects(open(file, 'some other password!'), /wrong password/);
    const changed = Buffer.from(file);
    changed[60] ^= 1;
    await assert.rejects(open(changed, PASSWORD), /wrong password, or the file is damaged/);
    await assert.rejects(open(file.subarray(0, -40), PASSWORD));
    await assert.rejects(seal({ users: [], counters: [], dailycounts: [] }, 'short'), /at least 16/);
  });
});
