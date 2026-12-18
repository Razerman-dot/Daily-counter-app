/**
 * All reads/writes of DailyCount go through this module.
 *
 * Concurrency guarantees
 * ----------------------
 *  - +N uses a single findOneAndUpdate with `$inc` + `upsert: true`. MongoDB
 *    applies $inc atomically, so N parallel taps always add up to N.
 *  - Two first-taps-of-the-day racing each other may both try to insert. The
 *    unique index rejects the loser with E11000; MongoDB ≥4.2 retries that
 *    internally, and we also retry once ourselves as a belt-and-braces measure.
 *  - −N only matches documents whose count is ≥ N (`count: { $gte: N }`), so
 *    the floor of 0 is enforced *inside* the atomic update – no read/modify/
 *    write window where two decrements could push the count negative.
 */
import { DailyCount } from '../models/DailyCount.js';

const DUPLICATE_KEY = 11000;

/** The most one day can hold, however it is counted. */
export const MAX_DAY_COUNT = 1_000_000;

/** How many recent tap ids each day remembers (enough for any retry window). */
const REMEMBERED_OPS = 200;

/**
 * Add `amount` (positive or negative) to the given day's count.
 *
 * `opId` (optional) makes this safe to repeat: the id is stored with the day in
 * the same atomic update, so a tap that was saved but whose reply got lost is
 * recognised when the app sends it again, and is not counted twice. Pass
 * `retry: true` on repeats so a tap saved just before midnight is found too.
 *
 * @returns {{ date: string, count: number, applied: boolean }}
 *   `applied` is false when the change was refused because the count would go
 *   below 0 or above MAX_DAY_COUNT.
 */
export async function incrementDay({ userId, counterId, date, amount, rate, opId, retry = false }) {
  if (!Number.isInteger(amount) || amount === 0) {
    throw new TypeError('amount must be a non-zero integer');
  }
  const key = { userId, counterId, date };

  if (opId && retry && (await DailyCount.exists({ userId, counterId, ops: opId }))) {
    return { date, count: await getDayCount(key), applied: true };
  }

  const filter = {
    ...key,
    count: amount > 0 ? { $lte: MAX_DAY_COUNT - amount } : { $gte: -amount },
    ...(opId ? { ops: { $ne: opId } } : {}),
  };
  const update = {
    $inc: { count: amount },
    ...rateStamp(rate),
    ...(opId ? { $push: { ops: { $each: [opId], $slice: -REMEMBERED_OPS } } } : {}),
  };

  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      const doc = await DailyCount.findOneAndUpdate(filter, update, { upsert: amount > 0, returnDocument: 'after', lean: true });
      if (doc) return { date, count: doc.count, applied: true };
    } catch (err) {
      // The day exists but didn't match the filter (or another first tap of
      // the day just created it). Find out which below.
      if (err?.code !== DUPLICATE_KEY) throw err;
    }
    const day = await DailyCount.findOne(key).select('count +ops').lean();
    const count = day?.count ?? 0;
    if (opId && day?.ops?.includes(opId)) return { date, count, applied: true };
    if (amount < 0 || count > MAX_DAY_COUNT - amount) return { date, count, applied: false };
    // Lost a race to create the day's record: it exists now, so try again.
  }
  throw new Error('Could not save the count, please try again');
}

/**
 * Replace a day's count with an exact number the user typed in.
 * One atomic upsert, so it can't create a duplicate record for the day.
 */
export async function setDayCount({ userId, counterId, date, count, rate }) {
  if (!Number.isInteger(count) || count < 0) {
    throw new TypeError('count must be a whole number ≥ 0');
  }
  const doc = await withDuplicateRetry(() =>
    DailyCount.findOneAndUpdate(
      { userId, counterId, date },
      { $set: { count, ...(rateStamp(rate).$set || {}) } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, lean: true }
    )
  );
  return { date, count: doc.count };
}

/** Set a day's count back to 0 (keeps the record so the day stays visible). */
export async function resetDay({ userId, counterId, date, rate }) {
  await DailyCount.updateOne({ userId, counterId, date }, { $set: { count: 0, ...(rateStamp(rate).$set || {}) } });
  return { date, count: 0 };
}

/**
 * Apply a new rate to a day's record (used when you change the rate: it
 * counts from today). `rate` null/undefined removes the day's own rate.
 */
export async function setDayRate({ userId, counterId, date, rate }) {
  const update = rate == null ? { $unset: { rate: 1 } } : { $set: { rate } };
  await DailyCount.updateOne({ userId, counterId, date }, update);
}

/**
 * Before a counter's rate changes: write the rate it had until now onto every
 * day that has none of its own, so past earnings stay exactly as they were.
 */
export async function freezePastRates({ userId, counterId, today, rate }) {
  await DailyCount.updateMany({ userId, counterId, date: { $ne: today }, rate: null }, { $set: { rate } });
}

/** `$set` fragment that stamps the counter's rate on the day, if it has one. */
function rateStamp(rate) {
  return typeof rate === 'number' && Number.isFinite(rate) ? { $set: { rate } } : {};
}

/** Current count for a day (0 when no record exists yet). */
export async function getDayCount({ userId, counterId, date }) {
  const doc = await DailyCount.findOne({ userId, counterId, date }, { count: 1 }).lean();
  return doc?.count ?? 0;
}

/** All records for a counter, optionally within [from, to], oldest first. */
export async function listDays({ userId, counterId, from, to }) {
  const filter = { userId, counterId };
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = from;
    if (to) filter.date.$lte = to;
  }
  return DailyCount.find(filter, { _id: 0, date: 1, count: 1, rate: 1 }).sort({ date: 1 }).lean();
}

async function withDuplicateRetry(fn, attempts = 2) {
  try {
    return await fn();
  } catch (err) {
    if (err?.code === DUPLICATE_KEY && attempts > 1) return withDuplicateRetry(fn, attempts - 1);
    throw err;
  }
}
