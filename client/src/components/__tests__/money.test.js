import { describe, expect, test } from 'vitest';
import { convertUsd, earningsUsd, formatMoney, formatRate, suggestedRate } from '../../lib/money.js';
import { startOfWeek } from '../../lib/date.js';
import { parseRate } from '../../pages/CountersPage.jsx';

describe('money', () => {
  test('earnings are exact to the cent', () => {
    expect(earningsUsd(48, 0.07)).toBe(3.36);
    expect(earningsUsd(3, 0.1)).toBe(0.3);
    expect(earningsUsd(0, 0.07)).toBe(0);
    expect(earningsUsd(10, null)).toBe(0);
  });

  test('formatting dollars and other currencies', () => {
    expect(formatMoney(3.36)).toBe('$3.36');
    expect(formatMoney(1234.5)).toBe('$1,234.50');
    expect(formatMoney(4626.65, 'NGN')).toBe('₦4,626.65');
    expect(formatMoney(3.11, 'EUR')).toBe('€3.11');
  });

  test('converting from dollars', () => {
    const rates = { USD: 1, NGN: 1376.98 };
    expect(convertUsd(3.36, 'NGN', rates)).toBeCloseTo(4626.65, 2);
    expect(convertUsd(3.36, 'USD', rates)).toBe(3.36);
    expect(convertUsd(3.36, 'XYZ', rates)).toBeNull();
    expect(convertUsd(3.36, 'NGN', null)).toBeNull();
  });

  test('rates show enough decimals', () => {
    expect(formatRate(0.07)).toBe('$0.07');
    expect(formatRate(0.0125)).toBe('$0.0125');
    expect(formatRate(2)).toBe('$2.00');
  });

  test('a new counter is offered the latest rate in use', () => {
    expect(suggestedRate([])).toBeNull();
    expect(suggestedRate([{ rate: null }, {}])).toBeNull();
    expect(suggestedRate([{ rate: 0.07 }, { rate: null }])).toBe(0.07);
    expect(suggestedRate([{ rate: 0.07 }, { rate: 0.1 }, { rate: 0 }])).toBe(0.1);
  });

  test('typing a rate', () => {
    expect(parseRate('0.07')).toBe(0.07);
    expect(parseRate('$0.07')).toBe(0.07);
    expect(parseRate(' .5 ')).toBe(0.5);
    expect(parseRate('0,07')).toBe(0.07);
    expect(parseRate('')).toBeNull();
    for (const bad of ['abc', '-1', '0.00001', '1e3', '20000']) expect(parseRate(bad)).toBeNaN();
  });
});

describe('weeks', () => {
  test('weeks start on Monday', () => {
    expect(startOfWeek('2026-12-11')).toBe('2026-12-07'); // Friday -> Monday
    expect(startOfWeek('2026-12-07')).toBe('2026-12-07'); // Monday
    expect(startOfWeek('2026-12-13')).toBe('2026-12-07'); // Sunday -> previous Monday
  });
});
