import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useCounters } from '../context/CountersContext.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/States.jsx';
import ConnectDialog from '../components/ConnectDialog.jsx';
import Money from '../components/Money.jsx';
import { earningsUsd, formatRate, suggestedRate } from '../lib/money.js';
import { EditIcon, LinkIcon, ListIcon, PlusIcon, TrashIcon } from '../components/Icons.jsx';

/** Create, rename and delete counters. */
export default function CountersPage() {
  const { counters, status, error, refresh, create, selected, setSelectedId } = useCounters();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  // New counters start with the rate already used elsewhere, so earnings (and
  // the converted amount) show from the first count. null = not edited yet.
  const [rateText, setRateText] = useState(null);
  const [rateError, setRateError] = useState('');
  const suggestion = suggestedRate(counters);
  const rateValue = rateText ?? (suggestion != null ? String(suggestion) : '');
  const [toDelete, setToDelete] = useState(null);
  const [connectId, setConnectId] = useState(null);
  // Read from the live list so the dialog reflects key changes immediately.
  const toConnect = counters.find((c) => c.id === connectId) || null;
  const closeConnect = useCallback(() => setConnectId(null), []);

  const handleCreate = async (e) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const rate = parseRate(rateValue);
    if (Number.isNaN(rate)) {
      setRateError('Enter an amount like 0.07 (up to 4 decimals), or leave it empty');
      return;
    }
    setCreating(true);
    try {
      await create(trimmed, rate);
      setName('');
      setRateText(null);
      toast.success(`“${trimmed}” created`);
      navigate('/');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Counters</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">Each counter keeps its own daily history.</p>
      </div>

      <form onSubmit={handleCreate} className="card space-y-3 p-4">
        <div>
          <label htmlFor="new-counter" className="label">
            New counter
          </label>
          <input
            id="new-counter"
            className="input"
            placeholder="e.g. Push-ups, Customers served"
            value={name}
            maxLength={50}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="new-counter-rate" className="label">
            Pay per count (US$) <span className="font-normal text-slate-500">– optional</span>
          </label>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate-500">$</span>
              <input
                id="new-counter-rate"
                className="input pl-7"
                inputMode="decimal"
                placeholder="e.g. 0.07"
                value={rateValue}
                onChange={(e) => {
                  setRateText(e.target.value);
                  setRateError('');
                }}
                aria-invalid={!!rateError}
                aria-describedby="new-counter-rate-help"
              />
            </div>
            <button type="submit" className="btn-primary shrink-0" disabled={creating || !name.trim()}>
              <PlusIcon className="h-4 w-4" />
              {creating ? 'Adding…' : 'Add'}
            </button>
          </div>
          <p id="new-counter-rate-help" className={`mt-1 text-xs ${rateError ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
            {rateError || 'Needed to show earnings and your currency. Leave it empty if this counter isn’t paid.'}
          </p>
        </div>
      </form>

      {status === 'loading' && <LoadingState />}
      {status === 'error' && <ErrorState error={error} onRetry={refresh} />}
      {status === 'ready' && counters.length === 0 && (
        <EmptyState icon={<ListIcon className="h-12 w-12" />} title="No counters" description="Add your first counter above." />
      )}
      {status === 'ready' && counters.length > 0 && (
        <ul className="card divide-y divide-slate-100 dark:divide-slate-800">
          {counters.map((c) => (
            <CounterRow
              key={c.id}
              counter={c}
              active={c.id === selected?.id}
              onOpen={() => {
                setSelectedId(c.id);
                navigate('/');
              }}
              onDelete={() => setToDelete(c)}
              onConnect={() => setConnectId(c.id)}
            />
          ))}
        </ul>
      )}

      <DeleteDialog counter={toDelete} onClose={() => setToDelete(null)} />
      <ConnectDialog counter={toConnect} onClose={closeConnect} />
    </div>
  );
}

/** "0.07" / "$0.07" / " 0,07 " -> 0.07; "" -> null (no rate); anything else -> NaN. */
export function parseRate(raw) {
  const s = String(raw ?? '').trim().replace(/^\$/, '').replace(',', '.').trim();
  if (s === '') return null;
  if (!/^\d+(\.\d{1,4})?$|^\.\d{1,4}$/.test(s)) return NaN;
  const n = Number(s);
  return n <= 10000 ? n : NaN;
}

function CounterRow({ counter, active, onOpen, onDelete, onConnect }) {
  const { saveCounter } = useCounters();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(counter.name);
  const [rateText, setRateText] = useState(counter.rate != null ? String(counter.rate) : '');
  const [rateError, setRateError] = useState('');
  const [saving, setSaving] = useState(false);

  const startEditing = () => {
    setValue(counter.name);
    setRateText(counter.rate != null ? String(counter.rate) : '');
    setRateError('');
    setEditing(true);
  };
  const cancel = () => setEditing(false);

  const save = async (e) => {
    e.preventDefault();
    const trimmed = value.trim();
    const rate = parseRate(rateText);
    if (Number.isNaN(rate)) {
      setRateError('Enter an amount like 0.07 (up to 4 decimals), or leave it empty');
      return;
    }
    const fields = {};
    if (trimmed && trimmed !== counter.name) fields.name = trimmed;
    if (rate !== (counter.rate ?? null)) fields.rate = rate;
    if (!Object.keys(fields).length) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      await saveCounter(counter.id, fields);
      toast.success(
        'rate' in fields
          ? fields.rate === null
            ? 'Pay rate removed'
            : `Pay rate set to ${formatRate(fields.rate)} each – from today`
          : 'Renamed'
      );
      setEditing(false);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <li className="p-3">
        <form onSubmit={save} className="space-y-3" onKeyDown={(e) => e.key === 'Escape' && cancel()}>
          <div>
            <label htmlFor={`rename-${counter.id}`} className="label">
              Counter label
            </label>
            <input
              id={`rename-${counter.id}`}
              className="input"
              value={value}
              maxLength={50}
              autoFocus
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor={`rate-${counter.id}`} className="label">
              Pay per count (US$) <span className="font-normal text-slate-500">– optional</span>
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate-500">$</span>
              <input
                id={`rate-${counter.id}`}
                className="input pl-7"
                inputMode="decimal"
                placeholder="e.g. 0.07"
                value={rateText}
                onChange={(e) => {
                  setRateText(e.target.value);
                  setRateError('');
                }}
                aria-invalid={!!rateError}
                aria-describedby={`rate-help-${counter.id}`}
              />
            </div>
            <p id={`rate-help-${counter.id}`} className={`mt-1 text-xs ${rateError ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
              {rateError || 'What you earn for each one, e.g. 0.07 per application. A change counts from today; past days keep their rate.'}
            </p>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="btn-ghost" onClick={cancel}>
              Cancel
            </button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="flex items-center gap-2 p-3">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50">
        <span
          className={`grid h-10 min-w-[2.5rem] place-items-center rounded-xl px-2 text-sm font-bold tabular-nums ${
            active ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
          }`}
        >
          {counter.today ?? 0}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{counter.name}</span>
          <span className="block text-xs text-slate-500">
            today
            {counter.rate != null && (
              <>
                {' · '}
                <Money usd={earningsUsd(counter.today ?? 0, counter.rate)} /> at {formatRate(counter.rate)} each
              </>
            )}
            {active ? ' · selected' : ''}
            {counter.key ? ' · connected' : ''}
          </span>
        </span>
      </button>
      <button
        type="button"
        className={`btn-ghost h-10 w-10 !p-0 ${counter.key ? 'text-brand-600 dark:text-brand-400' : ''}`}
        onClick={onConnect}
        aria-label={`Connect ${counter.name} to other apps`}
        title="Connect to other apps"
      >
        <LinkIcon className="h-4 w-4" />
      </button>
      <button type="button" className="btn-ghost h-10 w-10 !p-0" onClick={startEditing} aria-label={`Edit ${counter.name} (label and pay rate)`} title="Edit label and pay rate">
        <EditIcon className="h-4 w-4" />
      </button>
      <button
        type="button"
        className="btn-ghost h-10 w-10 !p-0 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
        onClick={onDelete}
        aria-label={`Delete ${counter.name}`}
      >
        <TrashIcon className="h-4 w-4" />
      </button>
    </li>
  );
}

function DeleteDialog({ counter, onClose }) {
  const { remove } = useCounters();
  return (
    <ConfirmDialog
      open={!!counter}
      title={`Delete “${counter?.name}”?`}
      message="This permanently deletes the counter and its entire daily history. This can’t be undone."
      confirmLabel="Delete forever"
      danger
      onCancel={onClose}
      onConfirm={async () => {
        try {
          await remove(counter.id);
          toast.success('Counter deleted');
          onClose();
        } catch (err) {
          toast.error(err.message);
        }
      }}
    />
  );
}
