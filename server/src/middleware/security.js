import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http.js';

/**
 * Brute-force protection for login/register: 20 attempts / 15 min / IP.
 * Successful requests don't count, so a normal user is never locked out.
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.isTest ? 1000 : 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many attempts. Please try again in a few minutes.' },
});

/**
 * "Forgot password" emails: 5 requests / hour / IP. Every request counts
 * (the reply is always 200), so this stops someone flooding an inbox.
 */
export const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: env.isTest ? 1000 : 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many reset requests. Please wait a while and try again.' },
});

/** The email typed into a form, as a rate-limit key. */
const byEmail = (req) => `email:${String(req.body?.email ?? '').trim().toLowerCase().slice(0, 254)}`;

/**
 * Per-account limits on top of the per-visitor ones: guessing one account's
 * password, or flooding one inbox, is capped however many addresses are used.
 */
export const loginEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.isTest ? 1000 : 20,
  keyGenerator: byEmail,
  standardHeaders: false,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many attempts for this account. Please try again in a few minutes.' },
});
export const resetEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: env.isTest ? 1000 : 5,
  keyGenerator: byEmail,
  standardHeaders: false,
  legacyHeaders: false,
  message: { error: 'Too many reset requests. Please wait a while and try again.' },
});

/** "Resend confirmation email" / change-email requests: 5 per hour per IP. */
export const emailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: env.isTest ? 1000 : 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many emails requested. Please wait a while and try again.' },
});

/** Generous global limit to blunt abuse without bothering fast tappers. */
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.isTest ? 100_000 : 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests, slow down a little.' },
});

/**
 * CSRF defence for cookie-authenticated, state-changing requests.
 *
 * Browsers cannot send a custom header cross-origin without a CORS preflight,
 * and our CORS policy only approves the configured frontend origin. So
 * requiring `X-Requested-With` on every non-GET request means a malicious
 * site can't forge one, even when the cookie is SameSite=None.
 */
export function requireAjaxHeader(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') === 'XMLHttpRequest') return next();
  next(new HttpError(403, 'Missing X-Requested-With header'));
}

/**
 * Counting from other apps (Chrome extension): 60 requests / minute / IP.
 * Plenty for clicking "Mark as applied", and caps abuse of a leaked key.
 */
export const hookLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.isTest ? 100_000 : 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many counts in a short time. Please slow down.' },
});

/** Restoring a backup: 30 per hour (each restore is a check plus a save). */
export const restoreLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: env.isTest ? 1000 : 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many restores. Please try again later.' },
});
