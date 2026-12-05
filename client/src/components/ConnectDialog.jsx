import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { countersApi } from '../api/endpoints.js';
import { useCounters } from '../context/CountersContext.jsx';
import { dayjs } from '../lib/date.js';
import { CheckIcon, CopyIcon, LinkIcon } from './Icons.jsx';

/** Copy text; falls back to select + execCommand where the Clipboard API is blocked. */
async function copyText(text, inputEl) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      inputEl?.select();
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

function CopyField({ id, label, value, mono = true }) {
  const ref = useRef(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (await copyText(value, ref.current)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error('Couldn’t copy – select the text and copy it yourself');
    }
  };
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          ref={ref}
          id={id}
          readOnly
          value={value}
          onFocus={(e) => e.target.select()}
          className={`input min-w-0 text-sm ${mono ? 'font-mono' : ''}`}
        />
        <button type="button" className="btn-secondary shrink-0" onClick={copy} aria-label={`Copy ${label}`}>
          {copied ? <CheckIcon className="h-4 w-4 text-emerald-600" /> : <CopyIcon className="h-4 w-4" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

/**
 * "Connect to other apps": create / replace / turn off a counter's counting key,
 * which the Daily Counter Chrome extension uses to count "Mark as applied" clicks.
 */
export default function ConnectDialog({ counter, onClose }) {
  const { updateCounter } = useCounters();
  const [freshKey, setFreshKey] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const open = !!counter;

  useEffect(() => {
    if (!open) return undefined;
    setFreshKey(null);
    setConfirmReplace(false);
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const create = async () => {
    setBusy(true);
    try {
      const res = await countersApi.createKey(counter.id);
      updateCounter(counter.id, { key: res.counter.key });
      setFreshKey(res.key);
      setConfirmReplace(false);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    try {
      const updated = await countersApi.revokeKey(counter.id);
      updateCounter(counter.id, { key: updated.key });
      toast.success('Counting key turned off');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const key = counter.key;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center" data-dialog-open>
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-labelledby="connect-title" className="card relative max-h-[90vh] w-full max-w-md space-y-4 overflow-y-auto p-6">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400">
            <LinkIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 id="connect-title" className="truncate text-lg font-semibold">
              Connect “{counter.name}”
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Let the Daily Counter Chrome extension add +1 here with one click on its icon or Alt+Shift+A – e.g. right after “Mark as Applied”.
            </p>
          </div>
        </div>

        {freshKey ? (
          <div className="space-y-4">
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" role="status">
              Copy this key into the extension’s settings now. For your security it won’t be shown again.
            </p>
            <CopyField id="counting-key" label="Counting key" value={freshKey} />
            <CopyField id="app-address" label="App address" value={window.location.origin} />
            <button type="button" className="btn-primary w-full" onClick={onClose}>
              Done
            </button>
          </div>
        ) : key ? (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm">
              <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
              <span>
                Key is on · created {dayjs(key.createdAt).format('D MMM YYYY')} · last used{' '}
                {key.lastUsedAt ? dayjs(key.lastUsedAt).format('D MMM, HH:mm') : 'never'}
              </span>
            </p>
            {confirmReplace ? (
              <div className="space-y-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700">
                <p>The current key stops working straight away. You’ll paste the new one into the extension.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-primary" onClick={create} disabled={busy}>
                    {busy ? 'Creating…' : 'Yes, make a new key'}
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => setConfirmReplace(false)} disabled={busy}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary" onClick={() => setConfirmReplace(true)} disabled={busy}>
                  Make a new key
                </button>
                <button
                  type="button"
                  className="btn-ghost text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
                  onClick={turnOff}
                  disabled={busy}
                >
                  Turn off
                </button>
              </div>
            )}
          </div>
        ) : (
          <button type="button" className="btn-primary w-full" onClick={create} disabled={busy}>
            {busy ? 'Creating…' : 'Create counting key'}
          </button>
        )}

        <p className="text-xs text-slate-500 dark:text-slate-400">
          A counting key can only add to (or undo) today’s count on this counter. It can’t log in, see your history or change anything else.
          Lost it? Just make a new one.
        </p>

        {!freshKey && (
          <button type="button" className="btn-ghost w-full" onClick={onClose}>
            Close
          </button>
        )}
      </div>
    </div>
  );
}
