/**
 * Counting from other apps (the Chrome extension, scripts, automations).
 *
 * They authenticate with a per-counter "counting key" sent as
 *   Authorization: Bearer dck_…
 * instead of the login cookie. A key can only add to / read today's count of
 * its own counter – it can't log in, read history or change anything else.
 */
import { Counter, COUNTING_KEY_PATTERN, hashCountingKey } from '../models/Counter.js';
import { User } from '../models/User.js';
import { getDayCount, incrementDay } from '../services/countService.js';
import { todayInTz } from '../utils/date.js';
import { toCents, toDollars } from '../utils/money.js';
import { HttpError, asyncHandler } from '../utils/http.js';

const BAD_KEY = 'This counting key is not valid. Create a new one in Daily Counter → Counters → Connect.';

/** Don't write "last used" on every single tap. */
const LAST_USED_RESOLUTION_MS = 60 * 1000;

/** Middleware: resolve the Bearer counting key to req.counter + req.user. */
export const requireCountingKey = asyncHandler(async (req, _res, next) => {
  const match = /^Bearer\s+(\S+)$/i.exec(req.get('Authorization') || '');
  const key = match?.[1];
  if (!key || !COUNTING_KEY_PATTERN.test(key)) throw new HttpError(401, BAD_KEY);

  const counter = await Counter.findOne({ keyHash: hashCountingKey(key) });
  if (!counter) throw new HttpError(401, BAD_KEY);
  const user = await User.findById(counter.userId);
  if (!user) throw new HttpError(401, BAD_KEY);

  if (!counter.keyLastUsedAt || Date.now() - counter.keyLastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
    Counter.updateOne({ _id: counter._id }, { $set: { keyLastUsedAt: new Date() } }).catch(() => {});
  }

  req.counter = counter;
  req.user = user;
  next();
});

/** GET /api/hook/status – check a key works; shows today's count. Changes nothing. */
export async function status(req, res) {
  const date = todayInTz(req.user.timezone);
  const count = await getDayCount({ userId: req.user._id, counterId: req.counter._id, date });
  res.json({ counter: req.counter.name, date, count, timezone: req.user.timezone, ...pay(req.counter, count) });
}

/** POST /api/hook/count  { amount?: 1 | -1 } – add (or undo) one for today. */
export async function count(req, res) {
  const date = todayInTz(req.user.timezone);
  const rate = typeof req.counter.rate === 'number' ? req.counter.rate : undefined;
  const result = await incrementDay({
    userId: req.user._id,
    counterId: req.counter._id,
    date,
    amount: req.valid.body.amount,
    rate,
  });
  res.json({ counter: req.counter.name, ...result, ...pay(req.counter, result.count) });
}

/** Rate and today's earnings (dollars) for responses. */
function pay(counter, count) {
  const rate = typeof counter.rate === 'number' ? counter.rate : null;
  return { rate, earnings: toDollars(toCents(count, rate)) };
}

// ---------------------------------------------------------------------------
// Managing keys (logged-in user, from the Counters page)
// ---------------------------------------------------------------------------

/** POST /api/counters/:id/key – create or replace the key. The key is returned ONCE. */
export async function createKey(req, res) {
  const counter = await Counter.findById(req.counter._id);
  const key = counter.issueKey();
  await counter.save();
  res.status(201).json({ key, counter: counter.toPublic() });
}

/** DELETE /api/counters/:id/key – turn the key off; anything using it stops counting. */
export async function revokeKey(req, res) {
  const counter = await Counter.findById(req.counter._id);
  counter.revokeKey();
  await counter.save();
  res.json({ ok: true, counter: counter.toPublic() });
}
