/**
 * Email verification, change email, delete account.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Counter } from '../src/models/Counter.js';
import { DailyCount } from '../src/models/DailyCount.js';
import { outbox } from '../src/services/mailer.js';
import { clearDb, startDb, stopDb } from './helpers.js';

const app = createApp();
const XHR = ['X-Requested-With', 'XMLHttpRequest'];

before(startDb);
after(stopDb);
beforeEach(async () => {
  await clearDb();
  outbox.length = 0;
});

const flush = () => new Promise((r) => setImmediate(r));

function device() {
  const agent = request.agent(app);
  const x = (method) => (url) => agent[method](url).set(...XHR);
  return { agent, get: (url) => agent.get(url), post: x('post'), patch: x('patch'), del: x('delete') };
}

async function registerUser(email = 'kim@example.com', password = 'password123') {
  const d = device();
  const res = await d.post('/api/auth/register').send({ name: 'Kim', email, password });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await flush();
  return { ...d, user: res.body.user };
}

/** Token from the last confirmation email sent to `to`. */
function verifyToken(to) {
  const mail = outbox.filter((m) => m.to === to && /confirm/i.test(m.subject)).at(-1);
  assert.ok(mail, `no confirmation email to ${to}`);
  const m = /verify-email\?token=([a-f0-9]{64})/.exec(mail.text);
  assert.ok(m, 'no verify link in email');
  return m[1];
}

const verify = (token) => request(app).post('/api/auth/verify-email').set(...XHR).send({ token });
const login = (email, password) => request(app).post('/api/auth/login').set(...XHR).send({ email, password });

describe('email verification', () => {
  test('sign-up sends a confirmation email; user starts unverified but can use the app', async () => {
    const d = await registerUser();
    assert.equal(d.user.emailVerified, false);
    assert.match(outbox[0].subject, /confirm your daily counter email/i);
    assert.equal((await d.get('/api/counters')).status, 200);
  });

  test('clicking the link confirms the email (even when not logged in) and only works once', async () => {
    const d = await registerUser();
    const token = verifyToken('kim@example.com');
    const res = await verify(token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.changed, false);
    assert.equal((await d.get('/api/auth/me')).body.user.emailVerified, true);
    assert.equal((await verify(token)).status, 400);
  });

  test('expired and unknown links are rejected', async () => {
    await registerUser();
    const token = verifyToken('kim@example.com');
    await User.updateOne({ email: 'kim@example.com' }, { $set: { verifyTokenExpires: new Date(Date.now() - 1) } });
    assert.equal((await verify(token)).status, 400);
    assert.equal((await verify('b'.repeat(64))).status, 400);
    assert.equal((await verify('nope')).status, 400);
  });

  test('resend: new link replaces the old; refused once verified', async () => {
    const d = await registerUser();
    const first = verifyToken('kim@example.com');
    const resend = await d.post('/api/auth/resend-verification');
    assert.equal(resend.status, 200);
    await flush();
    const second = verifyToken('kim@example.com');
    assert.notEqual(first, second);
    assert.equal((await verify(first)).status, 400);
    assert.equal((await verify(second)).status, 200);
    assert.equal((await d.post('/api/auth/resend-verification')).status, 400);
  });

  test('existing accounts (no emailVerified field) keep working and show as unverified', async () => {
    const d = await registerUser();
    await User.updateOne({ email: 'kim@example.com' }, { $unset: { emailVerified: 1 } });
    const me = await d.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.user.emailVerified, false);
  });

  test('resetting the password also confirms the email', async () => {
    await registerUser();
    await request(app).post('/api/auth/forgot-password').set(...XHR).send({ email: 'kim@example.com' });
    await flush();
    const token = /reset-password\?token=([a-f0-9]{64})/.exec(outbox.at(-1).text)[1];
    await request(app).post('/api/auth/reset-password').set(...XHR).send({ token, password: 'resetPass1' });
    const user = await User.findOne({ email: 'kim@example.com' });
    assert.equal(user.emailVerified, true);
  });
});

describe('change email', () => {
  test('needs the right password, a different email, and one nobody else uses', async () => {
    const d = await registerUser();
    await registerUser('taken@example.com');
    const wrong = await d.post('/api/auth/change-email').send({ newEmail: 'new@example.com', password: 'wrongpass1' });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.details[0].field, 'password');
    const same = await d.post('/api/auth/change-email').send({ newEmail: 'KIM@example.com', password: 'password123' });
    assert.equal(same.status, 400);
    const taken = await d.post('/api/auth/change-email').send({ newEmail: 'taken@example.com', password: 'password123' });
    assert.equal(taken.status, 409);
    const bad = await d.post('/api/auth/change-email').send({ newEmail: 'not-an-email', password: 'password123' });
    assert.equal(bad.status, 400);
  });

  test('email only changes after the link sent to the NEW address is clicked', async () => {
    const d = await registerUser();
    const res = await d.post('/api/auth/change-email').send({ newEmail: 'New@Example.com', password: 'password123' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.user.email, 'kim@example.com');
    assert.equal(res.body.user.pendingEmail, 'new@example.com');
    await flush();

    // Still logs in with the old email until confirmed.
    assert.equal((await login('kim@example.com', 'password123')).status, 200);
    assert.equal((await login('new@example.com', 'password123')).status, 401);

    const token = verifyToken('new@example.com');
    const confirmed = await verify(token);
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.changed, true);
    await flush();

    const me = (await d.get('/api/auth/me')).body.user;
    assert.equal(me.email, 'new@example.com');
    assert.equal(me.pendingEmail, null);
    assert.equal(me.emailVerified, true);
    assert.equal((await login('new@example.com', 'password123')).status, 200);
    assert.equal((await login('kim@example.com', 'password123')).status, 401);

    const notice = outbox.find((m) => m.to === 'kim@example.com' && /email was changed/i.test(m.subject));
    assert.ok(notice, 'old address should be told');
  });

  test('cancel a pending change: the link stops working', async () => {
    const d = await registerUser();
    await d.post('/api/auth/change-email').send({ newEmail: 'new@example.com', password: 'password123' });
    await flush();
    const token = verifyToken('new@example.com');
    const cancel = await d.del('/api/auth/change-email');
    assert.equal(cancel.status, 200);
    assert.equal(cancel.body.user.pendingEmail, null);
    assert.equal((await verify(token)).status, 400);
    assert.equal((await d.get('/api/auth/me')).body.user.email, 'kim@example.com');
  });

  test('if someone else takes the new email before it is confirmed, nothing changes', async () => {
    const d = await registerUser();
    await d.post('/api/auth/change-email').send({ newEmail: 'race@example.com', password: 'password123' });
    await flush();
    const token = verifyToken('race@example.com');
    await registerUser('race@example.com');
    const res = await verify(token);
    assert.equal(res.status, 409);
    const me = (await d.get('/api/auth/me')).body.user;
    assert.equal(me.email, 'kim@example.com');
    assert.equal(me.pendingEmail, null);
  });

  test('resend goes to the pending address', async () => {
    const d = await registerUser();
    await d.post('/api/auth/change-email').send({ newEmail: 'new@example.com', password: 'password123' });
    await flush();
    outbox.length = 0;
    await d.post('/api/auth/resend-verification');
    await flush();
    assert.equal(outbox[0].to, 'new@example.com');
  });
});

describe('delete account', () => {
  test('wrong or missing password -> 400 and nothing is deleted', async () => {
    const d = await registerUser();
    assert.equal((await d.del('/api/auth/me').send({ password: 'wrongpass1' })).status, 400);
    assert.equal((await d.del('/api/auth/me').send({})).status, 400);
    assert.equal(await User.countDocuments(), 1);
  });

  test('deletes the user, their counters and every count – and nobody else’s', async () => {
    const d = await registerUser();
    const other = await registerUser('other@example.com');
    const id = (await d.get('/api/counters')).body.counters[0].id;
    const otherId = (await other.get('/api/counters')).body.counters[0].id;
    await d.post(`/api/counters/${id}/set-today`).send({ count: 9 });
    await other.post(`/api/counters/${otherId}/set-today`).send({ count: 4 });

    const { d: laptop } = { d: device() };
    await laptop.post('/api/auth/login').send({ email: 'kim@example.com', password: 'password123' });

    const res = await d.del('/api/auth/me').send({ password: 'password123' });
    assert.equal(res.status, 200);
    await flush();

    assert.equal(await User.countDocuments({ email: 'kim@example.com' }), 0);
    assert.equal(await Counter.countDocuments({ userId: d.user.id }), 0);
    assert.equal(await DailyCount.countDocuments({ userId: d.user.id }), 0);
    assert.equal((await d.get('/api/auth/me')).status, 401);
    assert.equal((await laptop.get('/api/auth/me')).status, 401, 'other devices lose access too');
    assert.equal((await login('kim@example.com', 'password123')).status, 401);
    assert.ok(outbox.some((m) => m.to === 'kim@example.com' && /deleted/i.test(m.subject)));

    // The other user is untouched.
    assert.equal((await other.get(`/api/counters/${otherId}/today`)).body.count, 4);

    // The email can be used to sign up again.
    const again = await request(app)
      .post('/api/auth/register')
      .set(...XHR)
      .send({ name: 'Kim again', email: 'kim@example.com', password: 'password123' });
    assert.equal(again.status, 201);
  });
});
