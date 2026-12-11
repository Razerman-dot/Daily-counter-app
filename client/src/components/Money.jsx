import { useAuth } from '../context/AuthContext.jsx';
import { useRates } from '../hooks/useRates.js';
import { convertUsd, formatMoney } from '../lib/money.js';

/**
 * A dollar amount, plus the same amount in the user's own currency when they
 * chose one in Settings:  "$3.36 ≈ ₦4,626.65".
 *
 *  - `usd`: the amount in US dollars
 *  - `stacked`: put the converted amount on its own line (for big numbers)
 *  - `className` / `localClassName`: styling for each part
 */
export default function Money({ usd, stacked = false, className = '', localClassName = '' }) {
  const { user } = useAuth();
  const currency = user?.currency || 'USD';
  const wantsLocal = currency !== 'USD';
  const { data } = useRates(wantsLocal);
  const local = wantsLocal ? convertUsd(usd, currency, data?.rates) : null;

  return (
    <span className={stacked ? 'inline-flex flex-col' : ''}>
      <span className={className}>{formatMoney(usd, 'USD')}</span>
      {local !== null && (
        <span className={`text-slate-500 dark:text-slate-400 ${stacked ? 'text-xs font-normal' : 'ml-1 font-normal'} ${localClassName}`}>
          ≈ {formatMoney(local, currency)}
        </span>
      )}
    </span>
  );
}
