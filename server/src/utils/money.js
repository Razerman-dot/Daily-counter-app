/**
 * Earnings maths. Everything is done in whole cents so totals never drift
 * (48 × $0.07 is exactly $3.36, not 3.3600000000000003).
 */
import { diffDays, startOfMonth, startOfWeek } from './date.js';

/** The rate that applies to a day: its own (stamped when counted), else the counter's. */
export const effectiveRate = (dayRate, counterRate) =>
  typeof dayRate === 'number' ? dayRate : typeof counterRate === 'number' ? counterRate : null;

/** Earnings for `count` at `rate` dollars each, in whole cents. */
export const toCents = (count, rate) => (typeof rate === 'number' && count > 0 ? Math.round(count * rate * 100) : 0);

/** Cents -> dollars (2 decimals). */
export const toDollars = (cents) => Math.round(cents) / 100;

/** Earnings for one day record, in dollars. */
export const dayEarnings = (day, counterRate) => toDollars(toCents(day.count, effectiveRate(day.rate, counterRate)));

/**
 * Earnings summary over a counter's days (any order, missing days = 0),
 * matching the periods of computeStats: today, this week (Mon–Sun), this
 * month, all time, and the daily average from the first active day.
 */
export function computeEarnings(days, today, counterRate) {
  const weekStart = startOfWeek(today);
  const monthStart = startOfMonth(today);
  let todayC = 0;
  let weekC = 0;
  let monthC = 0;
  let allC = 0;
  let aheadC = 0;
  let firstDate = null;
  let best = null;

  for (const day of days) {
    const c = toCents(day.count, effectiveRate(day.rate, counterRate));
    if (day.date > today) {
      aheadC += c; // counted before moving to a timezone further west
      continue;
    }
    allC += c;
    if (day.date === today) todayC += c;
    if (day.date >= weekStart) weekC += c;
    if (day.date >= monthStart) monthC += c;
    if (day.count > 0 && (!firstDate || day.date < firstDate)) firstDate = day.date;
    if (c > 0 && (!best || c > best.cents || (c === best.cents && day.date > best.date))) best = { date: day.date, cents: c };
  }

  const trackedDays = firstDate ? diffDays(firstDate, today) + 1 : 0;
  return {
    rate: typeof counterRate === 'number' ? counterRate : null,
    today: toDollars(todayC),
    week: toDollars(weekC),
    month: toDollars(monthC),
    allTime: toDollars(allC + aheadC),
    dailyAverage: trackedDays ? toDollars(allC / trackedDays) : 0,
    bestDay: best ? { date: best.date, amount: toDollars(best.cents) } : null,
  };
}
