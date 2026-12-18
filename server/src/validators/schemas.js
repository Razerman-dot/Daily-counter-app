/** Zod schemas for every API input. */
import { z } from 'zod';
import mongoose from 'mongoose';
import { MAX_DAY_COUNT } from '../services/countService.js';
import { isValidDayKey, isValidTimeZone } from '../utils/date.js';

const email = z.string().trim().toLowerCase().email('Enter a valid email').max(254);
/** Rules for any NEW password (register, reset, change). Login accepts any string. */
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Password must include at least one letter and one number');
const name = z.string().trim().min(1, 'Name is required').max(60, 'Name is too long');
const timezone = z.string().refine(isValidTimeZone, 'Unknown timezone');
const dayKey = z.string().refine(isValidDayKey, 'Dates must be in YYYY-MM-DD format');

export const registerBody = z.object({
  name,
  email,
  password,
  timezone: timezone.optional(),
});

export const loginBody = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(128),
  // Keep me logged in after the browser is closed (default: yes).
  remember: z.boolean().optional().default(true),
});

export const forgotPasswordBody = z.object({ email });

export const resetPasswordBody = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/i, 'This reset link is invalid or has expired'),
  password,
});

export const verifyEmailBody = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/i, 'This confirmation link is invalid or has expired'),
});

export const changeEmailBody = z.object({
  newEmail: email,
  password: z.string().min(1, 'Enter your current password').max(128),
});

export const deleteAccountBody = z.object({
  password: z.string().min(1, 'Enter your password to confirm').max(128),
});

export const changePasswordBody = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password').max(128),
    newPassword: password,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: 'New password must be different from your current password',
    path: ['newPassword'],
  });

const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter code like NGN');

export const updateMeBody = z
  .object({ name: name.optional(), timezone: timezone.optional(), currency: currency.optional() })
  .refine((v) => v.name !== undefined || v.timezone !== undefined || v.currency !== undefined, 'Nothing to update');

export const counterIdParams = z.object({
  id: z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid counter id'),
});

const counterName = z.string().trim().min(1, 'Label is required').max(50, 'Label is too long (max 50)');

/** Pay per count in US dollars, e.g. 0.07. At most 4 decimal places. */
const payRate = z
  .number({ invalid_type_error: 'Rate must be a number' })
  .min(0, 'Rate can’t be negative')
  .max(10000, 'Rate is too large')
  .refine((v) => Math.abs(v * 10000 - Math.round(v * 10000)) < 1e-6, 'Use at most 4 decimal places');

export const counterBody = z.object({
  name: counterName,
  rate: payRate.nullable().optional(),
});

/** PATCH /counters/:id – rename and/or set the rate (null removes it). */
export const counterUpdateBody = z
  .object({ name: counterName.optional(), rate: payRate.nullable().optional() })
  .refine((v) => v.name !== undefined || v.rate !== undefined, 'Nothing to update');

/** Lets the app safely re-send a tap whose reply was lost (see incrementDay). */
const repeatable = {
  opId: z.string().regex(/^[A-Za-z0-9_-]{8,40}$/, 'Invalid opId').optional(),
  retry: z.boolean().optional(),
};

export const incrementBody = z.object({
  amount: z.union([z.literal(1), z.literal(-1)], {
    errorMap: () => ({ message: 'amount must be 1 or -1' }),
  }),
  ...repeatable,
});

/** Biggest number someone can type in at once (and the cap for a day's total). */
export const MAX_TYPED_COUNT = MAX_DAY_COUNT;

const typedNumber = (field, min) =>
  z
    .number({ invalid_type_error: `${field} must be a number`, required_error: `${field} is required` })
    .int(`${field} must be a whole number`)
    .min(min, min === 0 ? `${field} can’t be negative` : `${field} must be at least ${min}`)
    .max(MAX_TYPED_COUNT, `${field} can be at most ${MAX_TYPED_COUNT.toLocaleString('en-US')}`);

/** POST /:id/add – add a typed amount in one go (e.g. +25). */
export const addBody = z.object({ amount: typedNumber('Amount', 1), ...repeatable });

/** POST /:id/set-today – replace today's total with a typed number. */
export const setTodayBody = z.object({ count: typedNumber('Count', 0) });

export const historyQuery = z
  .object({ from: dayKey.optional(), to: dayKey.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, '`from` must be on or before `to`');

/** POST /api/hook/count – +1 (default) or -1 to undo. */
export const hookCountBody = z.object({
  amount: z
    .union([z.literal(1), z.literal(-1)], { errorMap: () => ({ message: 'amount must be 1 or -1' }) })
    .optional()
    .default(1),
});
