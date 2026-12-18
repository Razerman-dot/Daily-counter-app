/**
 * "Download my data" and "Restore" for one user.
 *
 * Restoring is deliberately one-directional: it adds missing counters and
 * days and raises counts that are lower than in the file. It never deletes
 * anything and never lowers a count, so restoring an old file is harmless.
 */
import { Counter } from '../models/Counter.js';
import { DailyCount } from '../models/DailyCount.js';
import { MAX_DAY_COUNT } from './countService.js';
import { effectiveRate } from '../utils/money.js';
import { addDays, isValidDayKey, todayInTz } from '../utils/date.js';
import { HttpError } from '../utils/http.js';

const APP = 'daily-counter';
const VERSION = 1;
export const MAX_COUNTERS = 25;
const MAX_DAYS = 100_000;

/** Everything needed to get the user's counts back. No email, password or keys. */
export async function exportUser(user) {
  const counters = await Counter.find({ userId: user._id }).sort({ createdAt: 1 }).lean();
  const days = await DailyCount.find({ userId: user._id }, { _id: 0, counterId: 1, date: 1, count: 1, rate: 1 }).sort({ date: 1 }).lean();
  const byCounter = new Map(counters.map((c) => [String(c._id), []]));
  for (const d of days) byCounter.get(String(d.counterId))?.push(d);

  return {
    app: APP,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    timezone: user.timezone,
    currency: user.currency || 'USD',
    counters: counters.map((c) => ({
      id: String(c._id),
      name: c.name,
      rate: c.rate ?? null,
      // The rate each day earns now is written down, so earnings come back the same.
      days: byCounter.get(String(c._id)).map((d) => ({ date: d.date, count: d.count, rate: effectiveRate(d.rate, c.rate) })),
    })),
  };
}

const bad = (message) => new HttpError(400, message);
const isRate = (r) => r === null || r === undefined || (typeof r === 'number' && Number.isFinite(r) && r >= 0 && r <= 10000);

/** Check a file by hand: it can be large and may have been edited. */
export function readBackup(file, today) {
  if (!file || typeof file !== 'object' || file.app !== APP || !Array.isArray(file.counters)) {
    throw bad('This isn’t a Daily Counter backup file.');
  }
  if (file.version !== VERSION) throw bad('This backup was made by a newer version of Daily Counter.');
  if (file.counters.length > MAX_COUNTERS) throw bad(`A backup can hold at most ${MAX_COUNTERS} counters.`);

  const latest = addDays(today, 1); // a day ahead is possible after changing timezone
  let total = 0;
  return file.counters.map((c) => {
    const name = typeof c?.name === 'string' ? c.name.trim() : '';
    if (!name || name.length > 50 || !isRate(c.rate) || !Array.isArray(c.days)) throw bad('This backup file is damaged: a counter can’t be read.');
    total += c.days.length;
    if (total > MAX_DAYS) throw bad('This backup file is too large.');
    const days = new Map();
    for (const d of c.days) {
      const ok = d && isValidDayKey(d.date) && d.date >= '2000-01-01' && d.date <= latest
        && Number.isInteger(d.count) && d.count >= 0 && d.count <= MAX_DAY_COUNT && isRate(d.rate);
      if (!ok) throw bad(`This backup file is damaged: a day in “${name}” can’t be read.`);
      if (d.count > 0 && d.count > (days.get(d.date)?.count ?? 0)) days.set(d.date, { count: d.count, rate: d.rate ?? null });
    }
    return { id: typeof c.id === 'string' ? c.id : '', name, rate: c.rate ?? null, days };
  });
}

/** Restore a file. With `dryRun` nothing is saved; the same summary is returned. */
export async function restoreUser(user, file, { dryRun = false } = {}) {
  const wanted = readBackup(file, todayInTz(user.timezone));
  const existing = await Counter.find({ userId: user._id }).sort({ createdAt: 1 });

  // Same counter by id; otherwise (new account, or deleted and re-made) by name.
  const free = new Set(existing);
  const take = (c) => { free.delete(c); return c; };
  const matched = wanted.map((w) => { const c = existing.find((e) => String(e._id) === w.id); return c && free.has(c) ? take(c) : null; });
  wanted.forEach((w, i) => { if (!matched[i]) { const c = [...free].find((e) => e.name === w.name); if (c) matched[i] = take(c); } });

  const newCounters = matched.filter((c) => !c).length;
  if (existing.length + newCounters > MAX_COUNTERS) throw bad(`That would make more than ${MAX_COUNTERS} counters. Delete some first.`);

  const summary = { counters: wanted.length, countersAdded: newCounters, daysAdded: 0, daysRaised: 0, daysUnchanged: 0 };
  const ops = [];
  for (const [i, w] of wanted.entries()) {
    let counter = matched[i];
    const have = new Map(counter ? (await DailyCount.find({ userId: user._id, counterId: counter._id }, { date: 1, count: 1 }).lean()).map((d) => [d.date, d.count]) : []);
    if (!counter) {
      counter = new Counter({ userId: user._id, name: w.name, ...(w.rate !== null ? { rate: w.rate } : {}) });
      if (!dryRun) await counter.save();
    } else if (counter.rate == null && w.rate !== null && have.size === 0) {
      counter.rate = w.rate; // an empty counter with the same name: bring its rate back too
      if (!dryRun) await counter.save();
    }
    for (const [date, { count, rate }] of w.days) {
      const now = have.get(date);
      if (now !== undefined && now >= count) { summary.daysUnchanged += 1; continue; }
      summary[now === undefined ? 'daysAdded' : 'daysRaised'] += 1;
      const key = { userId: user._id, counterId: counter._id, date };
      // $max can't lower a count even if you tap while this is running.
      ops.push({ updateOne: { filter: key, update: { $max: { count }, ...(rate !== null ? { $set: { rate } } : {}) }, upsert: true } });
    }
  }
  if (!dryRun) for (let i = 0; i < ops.length; i += 1000) await DailyCount.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
  return summary;
}
