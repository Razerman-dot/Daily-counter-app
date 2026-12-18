import { Counter } from '../models/Counter.js';
import { DailyCount } from '../models/DailyCount.js';
import { freezePastRates, getDayCount, incrementDay, listDays, resetDay, setDayCount, setDayRate } from '../services/countService.js';
import { computeEarnings, dayEarnings, effectiveRate, toCents, toDollars } from '../utils/money.js';
import { MAX_TYPED_COUNT } from '../validators/schemas.js';
import { computeStats } from '../utils/stats.js';
import { addDays, dayRange, diffDays, todayInTz } from '../utils/date.js';
import { slugify, toCsv } from '../utils/csv.js';
import { historyWorkbook } from '../services/excelExport.js';
import { getRates } from '../services/rates.js';
import { HttpError, asyncHandler } from '../utils/http.js';

const MAX_COUNTERS_PER_USER = 25;
const MAX_HISTORY_DAYS = 366;

/**
 * Route middleware: load the counter in :id and make sure it belongs to the
 * logged-in user. A counter owned by someone else returns 404 (not 403) so
 * we don't confirm that the id exists.
 */
export const loadCounter = asyncHandler(async (req, _res, next) => {
  const counter = await Counter.findOne({ _id: req.valid.params.id, userId: req.user._id });
  if (!counter) throw new HttpError(404, 'Counter not found');
  req.counter = counter;
  next();
});

/** Key identifying today's record for the current request. */
const todayKey = (req) => ({
  userId: req.user._id,
  counterId: req.counter._id,
  date: todayInTz(req.user.timezone),
});

/** The counter's pay rate ($ per count), or undefined if none is set. */
const rateOf = (counter) => (typeof counter.rate === 'number' ? counter.rate : undefined);

/** Today's earnings for a count on this counter, in dollars. */
const earningsFor = (counter, count) => toDollars(toCents(count, rateOf(counter)));

// ---------------------------------------------------------------------------
// Counter CRUD
// ---------------------------------------------------------------------------

/** GET /api/counters – the user's counters, each with today's count. */
export async function listCounters(req, res) {
  const today = todayInTz(req.user.timezone);
  const counters = await Counter.find({ userId: req.user._id }).sort({ createdAt: 1 });
  const todays = await DailyCount.find(
    { userId: req.user._id, date: today, counterId: { $in: counters.map((c) => c._id) } },
    { counterId: 1, count: 1, rate: 1 }
  ).lean();
  const byCounter = new Map(todays.map((d) => [d.counterId.toString(), d]));

  res.json({
    date: today,
    timezone: req.user.timezone,
    counters: counters.map((c) => {
      const day = byCounter.get(c._id.toString());
      const count = day?.count ?? 0;
      return { ...c.toPublic(), today: count, todayEarnings: day ? dayEarnings(day, rateOf(c)) : 0 };
    }),
  });
}

/** POST /api/counters */
export async function createCounter(req, res) {
  const total = await Counter.countDocuments({ userId: req.user._id });
  if (total >= MAX_COUNTERS_PER_USER) {
    throw new HttpError(400, `You can have at most ${MAX_COUNTERS_PER_USER} counters`);
  }
  const { name, rate } = req.valid.body;
  const counter = await Counter.create({ userId: req.user._id, name, ...(typeof rate === 'number' ? { rate } : {}) });
  res.status(201).json({ counter: { ...counter.toPublic(), today: 0, todayEarnings: 0 } });
}

/**
 * PATCH /api/counters/:id  { name?, rate? } – rename and/or change the pay
 * rate (null removes it). A new rate applies from today; past days keep the
 * rate they were counted at.
 */
export async function updateCounter(req, res) {
  const { name, rate } = req.valid.body;
  const oldRate = rateOf(req.counter);
  if (rate !== undefined && oldRate !== undefined && rate !== oldRate) {
    const { userId, counterId, date } = todayKey(req);
    await freezePastRates({ userId, counterId, today: date, rate: oldRate });
  }
  if (name !== undefined) req.counter.name = name;
  if (rate !== undefined) req.counter.rate = rate === null ? undefined : rate;
  await req.counter.save();
  if (rate !== undefined) await setDayRate({ ...todayKey(req), rate });
  res.json({ counter: req.counter.toPublic() });
}

/** Kept for older clients: same as updateCounter. */
export const renameCounter = updateCounter;

/** DELETE /api/counters/:id – removes the counter and its whole history. */
export async function deleteCounter(req, res) {
  await DailyCount.deleteMany({ userId: req.user._id, counterId: req.counter._id });
  await req.counter.deleteOne();
  res.json({ ok: true });
}

// ---------------------------------------------------------------------------
// Today
// ---------------------------------------------------------------------------

/** GET /api/counters/:id/today */
export async function getToday(req, res) {
  const key = todayKey(req);
  const count = await getDayCount(key);
  res.json({
    counterId: req.counter.id,
    date: key.date,
    timezone: req.user.timezone,
    count,
    rate: req.counter.rate ?? null,
    earnings: earningsFor(req.counter, count),
  });
}

/** POST /api/counters/:id/increment  { amount: 1 | -1 } */
export async function increment(req, res) {
  const result = await incrementDay({ ...todayKey(req), ...req.valid.body, rate: rateOf(req.counter) });
  res.json({ counterId: req.counter.id, timezone: req.user.timezone, ...result, earnings: earningsFor(req.counter, result.count) });
}

/** POST /api/counters/:id/add  { amount } – add a typed number in one go. */
export async function add(req, res) {
  const result = await incrementDay({ ...todayKey(req), ...req.valid.body, rate: rateOf(req.counter) });
  if (!result.applied) {
    throw new HttpError(400, `Today’s total can be at most ${MAX_TYPED_COUNT.toLocaleString('en-US')}`);
  }
  res.json({ counterId: req.counter.id, timezone: req.user.timezone, ...result, earnings: earningsFor(req.counter, result.count) });
}

/** POST /api/counters/:id/set-today  { count } – replace today's total. */
export async function setToday(req, res) {
  const result = await setDayCount({ ...todayKey(req), count: req.valid.body.count, rate: rateOf(req.counter) });
  res.json({ counterId: req.counter.id, timezone: req.user.timezone, applied: true, ...result, earnings: earningsFor(req.counter, result.count) });
}

/** POST /api/counters/:id/reset-today */
export async function resetToday(req, res) {
  const result = await resetDay({ ...todayKey(req), rate: rateOf(req.counter) });
  res.json({ counterId: req.counter.id, timezone: req.user.timezone, ...result });
}

// ---------------------------------------------------------------------------
// History, stats, export
// ---------------------------------------------------------------------------

/**
 * GET /api/counters/:id/history?from&to
 * Returns every day in the range (gaps filled with 0) so charts/calendars
 * don't need to do it. Defaults to the last 30 days.
 */
export async function history(req, res) {
  const today = todayInTz(req.user.timezone);
  const to = req.valid.query.to || today;
  const from = req.valid.query.from || addDays(to, -29);

  if (diffDays(from, to) + 1 > MAX_HISTORY_DAYS) {
    throw new HttpError(400, `Range too large (max ${MAX_HISTORY_DAYS} days)`);
  }

  const records = await listDays({ userId: req.user._id, counterId: req.counter._id, from, to });
  const byDate = new Map(records.map((r) => [r.date, r]));
  const counterRate = rateOf(req.counter);
  const days = dayRange(from, to).map((date) => {
    const r = byDate.get(date);
    const count = r?.count ?? 0;
    return { date, count, rate: effectiveRate(r?.rate, counterRate), earnings: r ? dayEarnings(r, counterRate) : 0 };
  });

  res.json({
    counterId: req.counter.id,
    timezone: req.user.timezone,
    today,
    from,
    to,
    total: days.reduce((sum, d) => sum + d.count, 0),
    rate: counterRate ?? null,
    totalEarnings: toDollars(days.reduce((sum, d) => sum + Math.round(d.earnings * 100), 0)),
    days,
  });
}

/** GET /api/counters/:id/stats */
export async function stats(req, res) {
  const today = todayInTz(req.user.timezone);
  const records = await listDays({ userId: req.user._id, counterId: req.counter._id });
  res.json({
    counterId: req.counter.id,
    timezone: req.user.timezone,
    date: today,
    ...computeStats(records, today),
    earnings: computeEarnings(records, today, rateOf(req.counter)),
  });
}

/** GET /api/counters/:id/export.xlsx – full history (or ?from&to) as an Excel workbook. */
export async function exportExcel(req, res) {
  const { from, to } = req.valid.query;
  const currency = req.user.currency || 'USD';
  const [days, rates] = await Promise.all([
    listDays({ userId: req.user._id, counterId: req.counter._id, from, to }),
    currency === 'USD' ? null : getRates().catch(() => null), // no rates: dollars only
  ]);
  const today = todayInTz(req.user.timezone);
  const file = await historyWorkbook({ counter: req.counter, days, currency, perDollar: rates?.rates?.[currency] ?? null, exportedOn: today });
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${slugify(req.counter.name)}-${today}.xlsx"`,
    'Cache-Control': 'no-store',
  });
  res.send(file);
}

/** GET /api/counters/:id/export.csv – full history (or ?from&to) as CSV. */
export async function exportCsv(req, res) {
  const { from, to } = req.valid.query;
  const records = await listDays({ userId: req.user._id, counterId: req.counter._id, from, to });
  const csv = toCsv(
    ['date', 'count', 'counter', 'rate_usd', 'earnings_usd'],
    records.map((r) => {
      const rate = effectiveRate(r.rate, rateOf(req.counter));
      return [r.date, r.count, req.counter.name, rate ?? '', rate == null ? '' : dayEarnings(r, rateOf(req.counter)).toFixed(2)];
    })
  );
  const filename = `${slugify(req.counter.name)}-history-${todayInTz(req.user.timezone)}.csv`;

  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  // BOM so Excel opens UTF-8 labels (e.g. emoji, accents) correctly.
  res.send('﻿' + csv);
}
