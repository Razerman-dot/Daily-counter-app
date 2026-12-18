import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { backupApi } from '../api/endpoints.js';
import { useCounters } from '../context/CountersContext.jsx';
import { dayjs } from '../lib/date.js';
import ConfirmDialog from './ConfirmDialog.jsx';
import { DownloadIcon } from './Icons.jsx';

const MAX_BYTES = 6 * 1024 * 1024;
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

/** "Add 2 counters and 31 days, and raise 1 day" – null when nothing would change. */
export function describeRestore(s) {
  const add = [s.countersAdded && plural(s.countersAdded, 'counter'), s.daysAdded && plural(s.daysAdded, 'day')].filter(Boolean).join(' and ');
  const raise = s.daysRaised ? `raise ${plural(s.daysRaised, 'day')} to the higher count in the file` : '';
  if (!add && !raise) return null;
  return [add && `add back ${add}`, raise].filter(Boolean).join(', and ');
}

/** Settings: save a copy of all my counts, or bring one back. */
export default function BackupCard() {
  const { refresh } = useCounters();
  const input = useRef(null);
  const [busy, setBusy] = useState(null); // 'download' | 'check'
  const [pending, setPending] = useState(null); // { file, text, date }

  const download = async () => {
    setBusy('download');
    try {
      await backupApi.download();
      toast.success('Backup downloaded. Keep it somewhere safe.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const choose = async (e) => {
    const chosen = e.target.files?.[0];
    e.target.value = ''; // so the same file can be chosen again
    if (!chosen) return;
    setBusy('check');
    try {
      if (chosen.size > MAX_BYTES) throw new Error('This file is too large to be a Daily Counter backup.');
      let file;
      try {
        file = JSON.parse(await chosen.text());
      } catch {
        throw new Error('This isn’t a Daily Counter backup file.');
      }
      const text = describeRestore(await backupApi.preview(file));
      if (!text) toast.success('Everything in this backup is already here. Nothing to restore.');
      else setPending({ file, text, date: file.exportedAt });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    try {
      const text = describeRestore(await backupApi.restore(pending.file));
      await refresh();
      toast.success(text ? 'Your counts were restored' : 'Everything was already here');
      setPending(null);
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="card space-y-3 p-5">
      <div>
        <h2 className="font-semibold">Backup</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Save a copy of all your counters and counts on your own device. Restoring adds back what’s missing. It never deletes or lowers a count.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" onClick={download} disabled={!!busy}>
          <DownloadIcon className="h-4 w-4" />
          {busy === 'download' ? 'Downloading…' : 'Download my data'}
        </button>
        <button type="button" className="btn-ghost" onClick={() => input.current?.click()} disabled={!!busy}>
          {busy === 'check' ? 'Checking file…' : 'Restore from a file'}
        </button>
        <input ref={input} type="file" accept=".json,application/json" className="hidden" onChange={choose} aria-label="Backup file to restore" />
      </div>
      <ConfirmDialog
        open={!!pending}
        title="Restore this backup?"
        message={pending ? `This backup${pending.date ? ` from ${dayjs(pending.date).format('D MMM YYYY, HH:mm')}` : ''} will ${pending.text}. Nothing will be deleted.` : ''}
        confirmLabel="Restore"
        onConfirm={restore}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
