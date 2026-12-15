/**
 * Money helpers. Earnings are always stored and calculated in US dollars
 * (whole cents); other currencies are only a display conversion.
 */

const formatters = new Map();

/** "$3.36", "₦4,626.65", "€3.11" – symbol and decimals per currency. */
export function formatMoney(amount, currency = 'USD') {
  const key = currency;
  if (!formatters.has(key)) {
    try {
      formatters.set(key, new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }));
    } catch {
      formatters.set(key, { format: (n) => `${currency} ${Number(n).toFixed(2)}` });
    }
  }
  return formatters.get(key).format(Number(amount) || 0);
}

/** Earnings in dollars for `count` at `rate` per count, exact to the cent. */
export function earningsUsd(count, rate) {
  if (typeof rate !== 'number' || !count) return 0;
  return Math.round(count * rate * 100) / 100;
}

/**
 * The pay rate to offer for a counter that has none: the one on the most
 * recently added counter that has a rate. Null if no counter has one.
 */
export function suggestedRate(counters) {
  for (let i = counters.length - 1; i >= 0; i -= 1) {
    if (counters[i].rate > 0) return counters[i].rate;
  }
  return null;
}

/** Convert dollars to `currency` with USD-based `rates`; null if unknown. */
export function convertUsd(usd, currency, rates) {
  if (!currency || currency === 'USD') return usd;
  const r = rates?.[currency];
  return typeof r === 'number' ? usd * r : null;
}

/** "Nigerian Naira" for "NGN" (falls back to the code). */
export function currencyName(code) {
  try {
    return new Intl.DisplayNames(['en'], { type: 'currency' }).of(code) || code;
  } catch {
    return code;
  }
}

/** A rate like 0.07 as "$0.07"; small rates keep up to 4 decimals ("$0.0125"). */
export function formatRate(rate) {
  if (typeof rate !== 'number') return '';
  const decimals = Math.min(4, Math.max(2, (String(rate).split('.')[1] || '').length));
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(rate);
}
