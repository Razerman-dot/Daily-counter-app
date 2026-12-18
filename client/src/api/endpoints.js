/** Thin, typed-ish wrappers around every API endpoint. */
import { api } from './client.js';

const data = (p) => p.then((r) => r.data);

export const authApi = {
  register: (body) => data(api.post('/auth/register', body)).then((d) => d.user),
  login: (body) => data(api.post('/auth/login', body)).then((d) => d.user),
  logout: () => data(api.post('/auth/logout')),
  me: () => data(api.get('/auth/me')).then((d) => d.user),
  updateMe: (body) => data(api.patch('/auth/me', body)).then((d) => d.user),
  logoutAll: () => data(api.post('/auth/logout-all')),
  forgotPassword: (email) => data(api.post('/auth/forgot-password', { email })),
  resetPassword: (token, password) => data(api.post('/auth/reset-password', { token, password })),
  changePassword: (currentPassword, newPassword) =>
    data(api.patch('/auth/change-password', { currentPassword, newPassword })).then((d) => d.user),
  verifyEmail: (token) => data(api.post('/auth/verify-email', { token })),
  resendVerification: () => data(api.post('/auth/resend-verification')),
  changeEmail: (newEmail, password) => data(api.post('/auth/change-email', { newEmail, password })),
  cancelEmailChange: () => data(api.delete('/auth/change-email')).then((d) => d.user),
  deleteAccount: (password) => data(api.delete('/auth/me', { data: { password } })),
};

/** Save a file through Axios, so the login cookie works cross-site too. */
async function download(url, fallbackName) {
  const res = await api.get(url, { responseType: 'blob' });
  const match = /filename="([^"]+)"/.exec(res.headers['content-disposition'] || '');
  const href = URL.createObjectURL(res.data);
  const a = Object.assign(document.createElement('a'), { href, download: match?.[1] || fallbackName });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** Taps give up waiting sooner, because they are re-sent automatically. */
const TAP_TIMEOUT_MS = 30_000;

export const countersApi = {
  list: () => data(api.get('/counters')),
  /** `rate` (dollars per count) is optional. */
  create: (name, rate = null) => data(api.post('/counters', { name, rate })).then((d) => d.counter),
  rename: (id, name) => data(api.patch(`/counters/${id}`, { name })).then((d) => d.counter),
  /** { name?, rate? } – rate in dollars per count, null to remove it. */
  update: (id, fields) => data(api.patch(`/counters/${id}`, fields)).then((d) => d.counter),
  remove: (id) => data(api.delete(`/counters/${id}`)),

  today: (id) => data(api.get(`/counters/${id}/today`)),
  /** `op` = { opId, retry }: makes re-sending after a lost reply safe. */
  increment: (id, amount, op) => data(api.post(`/counters/${id}/increment`, { amount, ...op }, { timeout: TAP_TIMEOUT_MS })),
  add: (id, amount, op) => data(api.post(`/counters/${id}/add`, { amount, ...op }, { timeout: TAP_TIMEOUT_MS })),
  setToday: (id, count) => data(api.post(`/counters/${id}/set-today`, { count })),
  resetToday: (id) => data(api.post(`/counters/${id}/reset-today`)),

  /** Counting key for other apps. The key is only returned by createKey, once. */
  createKey: (id) => data(api.post(`/counters/${id}/key`)),
  revokeKey: (id) => data(api.delete(`/counters/${id}/key`)).then((d) => d.counter),

  history: (id, params) => data(api.get(`/counters/${id}/history`, { params })),
  stats: (id) => data(api.get(`/counters/${id}/stats`)),

  exportExcel: (id) => download(`/counters/${id}/export.xlsx`, 'history.xlsx'),
  exportCsv: (id) => download(`/counters/${id}/export.csv`, 'history.csv'),
};

export const backupApi = {
  download: () => download('/backup', 'daily-counter-backup.json'),
  /** What restoring this file would change; saves nothing. */
  preview: (file) => data(api.post('/backup/restore', file, { params: { dryRun: 1 } })),
  restore: (file) => data(api.post('/backup/restore', file)),
};
