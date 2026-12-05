import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { HttpError, asyncHandler } from '../utils/http.js';

export const AUTH_COOKIE = 'dc_token';

/** Cookie options shared by set + clear (they must match for clear to work). */
function cookieOptions() {
  return {
    httpOnly: true, // not readable from JS -> safe from XSS token theft
    secure: env.cookie.secure,
    sameSite: env.cookie.sameSite,
    path: '/',
  };
}

/** Parse "7d" / "12h" / "30m" / seconds into milliseconds for the cookie maxAge. */
function expiresInMs(value) {
  const m = /^(\d+)\s*([smhd]?)$/.exec(String(value).trim());
  if (!m) return 7 * 24 * 3600 * 1000;
  const n = Number(m[1]);
  const unit = { '': 1, s: 1, m: 60, h: 3600, d: 86400 }[m[2]];
  return n * unit * 1000;
}

/**
 * Issue a signed JWT for the user and set it as an httpOnly cookie.
 *
 * The token carries the user's `tokenVersion` (`v`), so bumping that number
 * on the user (password change/reset, "log out everywhere") kills every
 * existing session at once.
 *
 * remember = true  -> cookie survives browser restarts until the JWT expires.
 * remember = false -> session cookie, deleted when the browser is closed
 *                     (the JWT inside still expires after JWT_EXPIRES_IN).
 */
export function setAuthCookie(res, user, { remember = true } = {}) {
  // `r` remembers the choice so a re-issued cookie (after changing password) keeps it.
  const token = jwt.sign({ sub: user._id.toString(), v: user.tokenVersion || 0, r: remember ? 1 : 0 }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
    algorithm: 'HS256',
  });
  const options = cookieOptions();
  if (remember) options.maxAge = expiresInMs(env.JWT_EXPIRES_IN);
  res.cookie(AUTH_COOKIE, token, options);
}

export function clearAuthCookie(res) {
  res.clearCookie(AUTH_COOKIE, cookieOptions());
}

/**
 * Require a valid session. On success attaches the full user document as
 * `req.user`. Anything else -> 401.
 */
export const requireAuth = asyncHandler(async (req, _res, next) => {
  const token = req.cookies?.[AUTH_COOKIE];
  if (!token) throw new HttpError(401, 'Not authenticated');

  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw new HttpError(401, 'Session expired, please log in again');
  }

  const user = await User.findById(payload.sub);
  if (!user) throw new HttpError(401, 'Account no longer exists');

  // Tokens issued before the last password change / "log out everywhere"
  // are no longer valid. (Tokens from before this field existed have no `v`
  // and count as version 0, so nobody is logged out by the upgrade.)
  if ((payload.v ?? 0) !== (user.tokenVersion || 0)) {
    throw new HttpError(401, 'You were logged out. Please log in again.');
  }

  req.user = user;
  req.authToken = payload;
  next();
});
