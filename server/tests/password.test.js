/**
 * Password management: rules, change password, forgot/reset, sessions.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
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

/** A logged-in "device": a supertest agent that keeps its own cookie. */
function device() {
  const agent = request.agent(app);
  const x = (method) => (url) => agent[method](url).set(...XHR);
  return { agent, get: (url) => agent.get(url), post: x('post'), patch: x('patch') };
}

async function registerUser(email = 'pat@example.com', password = 'password123') {
  const d = device();
  const res = await d.post('/api/auth/register').send({ name: 'Pat Doe', email, password });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return d;
}

async function loginDevice(email, password, extra = {}) {
  const d = device();
  const res = await d.post('/api/auth/login').send({ email, password, ...extra });
  return { d, res };
}

/** Pull the reset token out of the last email sent to `to`. */
function tokenFromEmail(to) {
  const mail = outbox.filter((m) => m.to === to && /reset your/i.test(m.subject)).at(-1);
  assert.ok(mail, `no email sent to ${to}`);
  const match = /reset-password\?token=([a-f0-9]{64})/.exec(mail.text);
  assert.ok(match, 'email has no reset link');
  return match[1];
}

/** Background emails are fire-and-forget; give them a tick to land. */
const flush = () => new Promise((r) => setImmediate(r));

describe('password rules', () => {
  test('register rejects passwords without a letter and a number', async () => {
    for (const password of ['12345678', 'abcdefgh', 'short1']) {
      const res = await request(app)
        .post('/api/auth/register')
        .set(...XHR)
        .send({ name: 'X', email: `x${password}@example.com`, password });
      assert.equal(res.status, 400, password);
    }
  });

  test('login still accepts any password string (no rule leak)', async () => {
    const res = await request(app).post('/api/auth/login').set(...XHR).send({ email: 'none@example.com', password: 'x' });
    assert.equal(res.status, 401);
  });
});

describe('remember me', () => {
  test('remember=false gives a browser-session cookie; default is persistent', async () => {
    await registerUser('rm@example.com');
    const persistent = await loginDevice('rm@example.com', 'password123');
    assert.match(persistent.res.headers['set-cookie'][0], /Max-Age=/i);

    const session = await loginDevice('rm@example.com', 'password123', { remember: false });
    assert.equal(session.res.status, 200);
    assert.doesNotMatch(session.res.headers['set-cookie'][0], /Max-Age=|Expires=/i);
    assert.equal((await session.d.get('/api/auth/me')).status, 200);
  });
});

describe('change password', () => {
  test('wrong current password -> 400 on that field, password unchanged', async () => {
    const d = await registerUser();
    const res = await d.patch('/api/auth/change-password').send({ currentPassword: 'nope1234', newPassword: 'newpass456' });
    assert.equal(res.status, 400);
    assert.equal(res.body.details[0].field, 'currentPassword');
    assert.equal((await loginDevice('pat@example.com', 'password123')).res.status, 200);
  });

  test('new password must differ and follow the rules', async () => {
    const d = await registerUser();
    const same = await d.patch('/api/auth/change-password').send({ currentPassword: 'password123', newPassword: 'password123' });
    assert.equal(same.status, 400);
    assert.equal(same.body.details[0].field, 'newPassword');
    const weak = await d.patch('/api/auth/change-password').send({ currentPassword: 'password123', newPassword: 'abc' });
    assert.equal(weak.status, 400);
  });

  test('success: this device stays in, other devices are logged out, email sent', async () => {
    const phone = await registerUser();
    const { d: laptop } = await loginDevice('pat@example.com', 'password123');
    assert.equal((await laptop.get('/api/auth/me')).status, 200);

    const res = await phone.patch('/api/auth/change-password').send({ currentPassword: 'password123', newPassword: 'brandNew2026' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(res.body.user.passwordChangedAt);

    assert.equal((await phone.get('/api/auth/me')).status, 200, 'current device should stay logged in');
    assert.equal((await phone.get('/api/counters')).status, 200);
    assert.equal((await laptop.get('/api/auth/me')).status, 401, 'other device should be logged out');

    assert.equal((await loginDevice('pat@example.com', 'password123')).res.status, 401);
    assert.equal((await loginDevice('pat@example.com', 'brandNew2026')).res.status, 200);

    await flush();
    assert.match(outbox.at(-1).subject, /password was changed/i);
  });

  test('requires login', async () => {
    const res = await request(app)
      .patch('/api/auth/change-password')
      .set(...XHR)
      .send({ currentPassword: 'password123', newPassword: 'brandNew2026' });
    assert.equal(res.status, 401);
  });
});

describe('forgot / reset password', () => {
  test('same response for known and unknown emails; only known gets an email', async () => {
    await registerUser('known@example.com');
    const known = await request(app).post('/api/auth/forgot-password').set(...XHR).send({ email: 'KNOWN@example.com' });
    const unknown = await request(app).post('/api/auth/forgot-password').set(...XHR).send({ email: 'ghost@example.com' });
    assert.equal(known.status, 200);
    assert.equal(unknown.status, 200);
    assert.deepEqual(known.body, unknown.body);

    await flush();
    const resets = outbox.filter((m) => /reset your/i.test(m.subject));
    assert.equal(resets.length, 1);
    assert.equal(resets[0].to, 'known@example.com');
    assert.match(resets[0].text, /http:\/\/localhost:5173\/reset-password\?token=/);
  });

  test('only a hash of the token is stored', async () => {
    await registerUser();
    await request(app).post('/api/auth/forgot-password').set(...XHR).send({ email: 'pat@example.com' });
    await flush();
    const token = tokenFromEmail('pat@example.com');
    const user = await User.findOne({ email: 'pat@example.com' }).select('+resetTokens');
    assert.equal(user.resetTokens.length, 1);
    assert.ok(user.resetTokens[0].hash);
    assert.notEqual(user.resetTokens[0].hash, token);
    assert.ok(user.resetTokens[0].expires > new Date());
  });

  test('full flow: reset logs out every device, link works once, new password works', async () => {
    const phone = await registerUser();
    await request(app).post('/api/auth/forgot-password').set(...XHR).send({ email: 'pat@example.com' });
    await flush();
    const token = tokenFromEmail('pat@example.com');

    const reset = await request(app).post('/api/auth/reset-password').set(...XHR).send({ token, password: 'resetPass99' });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));

    assert.equal((await phone.get('/api/auth/me')).status, 401, 'old sessions must end');
    assert.equal((await loginDevice('pat@example.com', 'password123')).res.status, 401);
    assert.equal((await loginDevice('pat@example.com', 'resetPass99')).res.status, 200);

    const again = await request(app).post('/api/auth/reset-password').set(...XHR).send({ token, password: 'another123' });
    assert.equal(again.status, 400, 'token must be single-use');
  });

  test('a link submitted twice at once only works once', async () => {
    await registerUser();
    await request(app).post('/api/auth/forgot-password').set(...XHR).send({ email: 'pat@example.com' });
    await flush();
    const token = tokenFromEmail('pat@example.com');
    const results = await Promise.all(
      ['raceOne111', 'raceTwo222'].map((password) =>
        request(app).post('/api/auth/reset-password').set(...XHR).send({ token, password })
      )
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  });

  test('expired, unknown and malformed tokens are rejected', async () => {
    await registerUser();
    await request(app).post('/api/auth/forgot-password').set(...XHR).send({ email: 'pat@example.com' });
    await flush();
    const token = tokenFromEmail('pat@example.com');
    await User.updateOne({ email: 'pat@example.com' }, { $set: { 'resetTokens.$[].expires': new Date(Date.now() - 1000) } });

    const expired = await request(app).post('/api/auth/reset-password').set(...XHR).send({ token, password: 'resetPass99' });
    assert.equal(expired.status, 400);
    const unknown = await request(app)
      .post('/api/auth/reset-password')
      .set(...XHR)
      .send({ token: 'a'.repeat(64), password: 'resetPass99' });
    assert.equal(unknown.status, 400);
    const malformed = await request(app).post('/api/auth/reset-password').set(...XHR).send({ token: 'abc', password: 'resetPass99' });
    assert.equal(malformed.status, 400);
    assert.equal((await loginDevice('pat@example.com', 'password123')).res.status, 200, 'password unchanged');
  });

  /** Request `n` reset emails and return their tokens, oldest first. */
  async function requestLinks(n, email = 'pat@example.com') {
    const tokens = [];
    for (let i = 0; i < n; i++) {
      await request(app).post('/api/auth/forgot-password').set(...XHR).send({ email });
      await flush();
      tokens.push(tokenFromEmail(email));
    }
    return tokens;
  }
  const resetWith = (token, password = 'resetPass99') =>
    request(app).post('/api/auth/reset-password').set(...XHR).send({ token, password });

  test('asking again does NOT break the earlier link; using one cancels all', async () => {
    await registerUser();
    const [first, second] = await requestLinks(2);
    assert.notEqual(first, second);

    // The older email's link still works (the case that confused real users)...
    assert.equal((await resetWith(first)).status, 200);
    // ...and once one link is used, the other one is dead too.
    assert.equal((await resetWith(second, 'another123')).status, 400);
    assert.equal((await loginDevice('pat@example.com', 'resetPass99')).res.status, 200);
  });

  test('only the 3 most recent links stay valid', async () => {
    await registerUser();
    const tokens = await requestLinks(4);
    const user = await User.findOne({ email: 'pat@example.com' }).select('+resetTokens');
    assert.equal(user.resetTokens.length, 3);
    assert.equal((await resetWith(tokens[0])).status, 400, 'oldest link was dropped');
    assert.equal((await resetWith(tokens[1])).status, 200);
  });

  test('changing password cancels every pending link', async () => {
    const d = await registerUser();
    const tokens = await requestLinks(2);
    await d.patch('/api/auth/change-password').send({ currentPassword: 'password123', newPassword: 'changed123' });
    for (const t of tokens) assert.equal((await resetWith(t)).status, 400);
  });

  test('two different links submitted at the same moment: only one wins', async () => {
    await registerUser();
    const [a, b] = await requestLinks(2);
    const results = await Promise.all([resetWith(a, 'raceOne111'), resetWith(b, 'raceTwo222')]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  });
});

describe('sessions', () => {
  test('logout-all ends every session, including the current one', async () => {
    const phone = await registerUser();
    const { d: laptop } = await loginDevice('pat@example.com', 'password123');
    const res = await phone.post('/api/auth/logout-all');
    assert.equal(res.status, 200);
    assert.equal((await phone.get('/api/auth/me')).status, 401);
    assert.equal((await laptop.get('/api/auth/me')).status, 401);
    assert.equal((await loginDevice('pat@example.com', 'password123')).res.status, 200, 'can log back in');
  });

  test('tokens issued before tokenVersion existed still work (no forced logout on upgrade)', async () => {
    const d = await registerUser();
    await User.updateOne({ email: 'pat@example.com' }, { $unset: { tokenVersion: 1 } });
    assert.equal((await d.get('/api/auth/me')).status, 200);
  });
});
