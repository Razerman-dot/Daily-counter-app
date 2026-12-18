/**
 * A counter's history as a real Excel workbook: a Daily sheet, a Weekly sheet
 * and a short About sheet. (A CSV can't set column widths, so Excel showed
 * its dates as ########.)
 */
import writeExcelFile from 'write-excel-file/node';
import { effectiveRate, toCents, toDollars } from '../utils/money.js';
import { addDays, startOfWeek } from '../utils/date.js';

const HEAD = { fontWeight: 'bold', backgroundColor: '#4f46e5', color: '#ffffff', alignVertical: 'center', height: 22 };
const TOTAL = { fontWeight: 'bold', backgroundColor: '#eef2ff' };
const MONEY = '#,##0.00';
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const asDate = (dayKey) => new Date(`${dayKey}T00:00:00.000Z`);
const head = (value, right) => ({ value, ...HEAD, align: right ? 'right' : 'left' });
const text = (value, style) => ({ value, type: String, ...style });
const date = (dayKey) => ({ value: asDate(dayKey), type: Date, format: 'dd mmm yyyy', align: 'left' });
const number = (value, format = '#,##0', style) => ({ value, type: Number, format, ...style });
const blank = (style) => ({ value: '', type: String, ...style });

/**
 * @param days       [{ date, count, rate? }] oldest first
 * @param currency   the user's currency code; `perDollar` its rate, or null
 */
export async function historyWorkbook({ counter, days, currency, perDollar, exportedOn }) {
  const rows = days.map((d) => {
    const rate = effectiveRate(d.rate, counter.rate);
    return { date: d.date, count: d.count, rate, cents: toCents(d.count, rate) };
  });
  const paid = rows.some((r) => r.rate !== null);
  const local = paid && currency && currency !== 'USD' && typeof perDollar === 'number';
  const money = (cents, style) => [
    ...(paid ? [number(toDollars(cents), MONEY, style)] : []),
    ...(local ? [number(Math.round(cents * perDollar) / 100, MONEY, style)] : []),
  ];
  const moneyHeads = [...(paid ? [head('Earned (US$)', true)] : []), ...(local ? [head(`Earned (${currency})`, true)] : [])];
  const moneyWidths = [...(paid ? [{ width: 16 }] : []), ...(local ? [{ width: 18 }] : [])];
  const count = rows.reduce((s, r) => s + r.count, 0);
  const cents = rows.reduce((s, r) => s + r.cents, 0);
  const worked = rows.filter((r) => r.count > 0).length;

  const daily = [
    [head('Date'), head('Day'), head('Count', true), ...(paid ? [head('Rate (US$)', true)] : []), ...moneyHeads],
    ...rows.map((r) => [
      date(r.date),
      text(DAY_NAMES[asDate(r.date).getUTCDay()]),
      number(r.count),
      ...(paid ? [r.rate === null ? blank() : number(r.rate, '0.00##')] : []),
      ...money(r.cents),
    ]),
    [text('Total', TOTAL), text(`${worked} day${worked === 1 ? '' : 's'}`, TOTAL), number(count, '#,##0', TOTAL), ...(paid ? [blank(TOTAL)] : []), ...money(cents, TOTAL)],
  ];

  const weeks = new Map();
  for (const r of rows) {
    const start = startOfWeek(r.date);
    const w = weeks.get(start) ?? { worked: 0, count: 0, cents: 0 };
    weeks.set(start, { worked: w.worked + (r.count > 0 ? 1 : 0), count: w.count + r.count, cents: w.cents + r.cents });
  }
  const weekly = [
    [head('Week from (Monday)'), head('To (Sunday)'), head('Days worked', true), head('Count', true), ...moneyHeads],
    ...[...weeks].map(([start, w]) => [date(start), date(addDays(start, 6)), number(w.worked), number(w.count), ...money(w.cents)]),
    [text('Total', TOTAL), blank(TOTAL), number(worked, '#,##0', TOTAL), number(count, '#,##0', TOTAL), ...money(cents, TOTAL)],
  ];

  const about = [
    [text('Counter', { fontWeight: 'bold' }), text(counter.name)],
    [text('Exported on', { fontWeight: 'bold' }), date(exportedOn)],
    ...(paid ? [[text('Pay rate now', { fontWeight: 'bold' }), text(typeof counter.rate === 'number' ? `US$ ${counter.rate} each` : 'None')]] : []),
    ...(local
      ? [[text('Conversion', { fontWeight: 'bold' }), text(`US$ 1 = ${currency} ${perDollar.toLocaleString('en-US', { maximumFractionDigits: 4 })} on the day of export (Rates By Exchange Rate API)`)]]
      : []),
  ];

  return writeExcelFile([
    { sheet: 'Daily', data: daily, columns: [{ width: 16 }, { width: 14 }, { width: 11 }, ...(paid ? [{ width: 13 }] : []), ...moneyWidths], stickyRowsCount: 1 },
    { sheet: 'Weekly', data: weekly, columns: [{ width: 22 }, { width: 16 }, { width: 14 }, { width: 11 }, ...moneyWidths], stickyRowsCount: 1 },
    { sheet: 'About', data: about, columns: [{ width: 16 }, { width: 80 }] },
  ]).toBuffer();
}
