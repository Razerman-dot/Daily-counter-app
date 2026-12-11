import { useState } from 'react';
import { countersApi } from '../api/endpoints.js';
import { useAsync } from '../hooks/useAsync.js';
import { addDays, formatDay, startOfWeek } from '../lib/date.js';
import HistoryChart from './HistoryChart.jsx';
import Money from './Money.jsx';
import { ChevronLeft, ChevronRight } from './Icons.jsx';
import { ErrorState, LoadingState } from './States.jsx';

/** "1 – 7 Dec 2026", or "29 Nov – 5 Dec 2026" across months. */
function weekRange(from, to) {
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const left = formatDay(from, sameMonth ? 'D' : sameYear ? 'D MMM' : 'D MMM YYYY');
  return `${left} – ${formatDay(to, 'D MMM YYYY')}`;
}

/**
 * One week (Monday–Sunday) at a time, with arrows to go back to last week and
 * any earlier week. Shows each day's count (and earnings if a rate is set)
 * plus the week's totals.
 */
export default function WeekView({ counter, today }) {
  const thisWeek = startOfWeek(today);
  const [weekStart, setWeekStart] = useState(thisWeek);
  const weekEnd = addDays(weekStart, 6);
  const week = useAsync(() => countersApi.history(counter.id, { from: weekStart, to: weekEnd }), [counter.id, weekStart]);

  const weeksAgo = Math.round((Date.parse(thisWeek) - Date.parse(weekStart)) / (7 * 86400000));
  const title = weeksAgo === 0 ? 'This week' : weeksAgo === 1 ? 'Last week' : `${weeksAgo} weeks ago`;
  const days = week.data?.days || [];
  const total = week.data?.total ?? 0;
  const hasRate = days.some((d) => d.rate != null) || counter.rate != null;
  const activeDays = days.filter((d) => d.count > 0).length;

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="week-title">
      <div className="mb-3 flex items-center justify-between gap-2">
        <button type="button" className="btn-ghost h-9 w-9 !p-0" onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label="Previous week">
          <ChevronLeft />
        </button>
        <div className="min-w-0 text-center">
          <h2 id="week-title" className="font-semibold">
            {title}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">{weekRange(weekStart, weekEnd)}</p>
        </div>
        <button
          type="button"
          className="btn-ghost h-9 w-9 !p-0"
          onClick={() => setWeekStart(addDays(weekStart, 7))}
          disabled={weekStart >= thisWeek}
          aria-label="Next week"
        >
          <ChevronRight />
        </button>
      </div>

      {week.status === 'loading' && <LoadingState className="py-10" label="Loading week…" />}
      {week.status === 'error' && <ErrorState error={week.error} onRetry={week.reload} />}
      {week.status === 'ready' && (
        <>
          <div className={`mb-4 grid gap-3 ${hasRate ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <div className="rounded-xl bg-slate-50 p-3 text-center dark:bg-slate-800/60">
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Total</div>
              <div className="text-2xl font-bold tabular-nums">{total.toLocaleString()}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                on {activeDays} day{activeDays === 1 ? '' : 's'}
              </div>
            </div>
            {hasRate && (
              <div className="rounded-xl bg-emerald-50 p-3 text-center dark:bg-emerald-500/10">
                <div className="text-xs font-medium uppercase tracking-wide text-emerald-700 dark:text-emerald-400">Earned</div>
                <Money usd={week.data.totalEarnings ?? 0} stacked className="text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300" />
              </div>
            )}
          </div>

          {total > 0 && <HistoryChart days={days} today={today} />}

          <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
            {days.map((d) => {
              const future = d.date > today;
              return (
                <li key={d.date} className={`flex items-center justify-between gap-3 py-2 text-sm ${future ? 'opacity-40' : ''}`}>
                  <span className={d.date === today ? 'font-semibold text-brand-600 dark:text-brand-400' : ''}>
                    {d.date === today ? `Today · ${formatDay(d.date, 'ddd D MMM')}` : formatDay(d.date, 'dddd, D MMM')}
                  </span>
                  <span className="flex items-baseline gap-3 tabular-nums">
                    {hasRate && !future && <Money usd={d.earnings ?? 0} className="text-xs text-emerald-700 dark:text-emerald-400" localClassName="text-xs" />}
                    <span className="w-10 text-right font-semibold">{future ? '–' : d.count.toLocaleString()}</span>
                  </span>
                </li>
              );
            })}
          </ul>

          {weeksAgo > 0 && (
            <button type="button" className="btn-ghost mt-2 w-full text-sm" onClick={() => setWeekStart(thisWeek)}>
              Back to this week
            </button>
          )}
        </>
      )}
    </section>
  );
}
