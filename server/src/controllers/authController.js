import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { User, hashResetToken } from '../models/User.js';
import { Counter } from '../models/Counter.js';
import { DailyCount } from '../models/DailyCount.js';
import { clearAuthCookie, setAuthCookie } from '../middleware/auth.js';
import { HttpError } from '../utils/http.js';
import { DEFAULT_TIMEZONE } from '../utils/date.js';
import { getRates } from '../services/rates.js';
import {
  accountDeletedEmail,
  emailChangedEmail,
  passwordChangedEmail,
  resetPasswordEmail,
  sendMailInBackground,
  verifyEmailEmail,
} from '../services/mailer.js';

/** Email confirmation links stay valid this long. */
export const VERIFY_TOKEN_TTL_HOURS = 24;

const EMAIL_TAKEN = 'An account with that email already exists';
const INVALID_VERIFY_LINK = 'This confirmation link is invalid or has expired. Request a new one from the app.';

/** Is `err` MongoDB's duplicate-key error for the email index? */
const isDuplicateEmail = (err) => err?.code === 11000 && (err.keyPattern?.email || /email/.test(err.message));

/** Create a verification token on `user`, save, and email the link. */
async function sendVerification(user) {
  const token = user.createVerifyToken(VERIFY_TOKEN_TTL_HOURS);
  await user.save();
  const isChange = !!user.pendingEmail;
  sendMailInBackground({
    to: user.pendingEmail || user.email,
    ...verifyEmailEmail({
      name: user.name,
      link: `${env.appUrl}/verify-email?token=${token}`,
      hours: VERIFY_TOKEN_TTL_HOURS,
      isChange,
    }),
  });
}

// Used to burn the same bcrypt time when an email doesn't exist, so response
// timing doesn't reveal which emails are registered.
let dummyHash;
const getDummyHash = async () => (dummyHash ??= await bcrypt.hash('not-a-real-password', 12));

/** Same reply whether or not the email exists, so it can't be used to find accounts. */
export const FORGOT_PASSWORD_MESSAGE =
  'If an account exists for that email, we’ve sent a link to reset your password. Check your inbox (and spam folder).';

const INVALID_RESET_LINK = 'This reset link is invalid or has expired. Please request a new one.';

/** POST /api/auth/register */
export async function register(req, res) {
  const { name, email, password, timezone } = req.valid.body;

  if (await User.exists({ email })) {
    throw new HttpError(409, EMAIL_TAKEN);
  }

  const user = new User({ name, email, timezone: timezone || DEFAULT_TIMEZONE });
  await user.setPassword(password);
  try {
    await user.save();
  } catch (err) {
    // Two sign-ups with the same email at the same moment.
    if (isDuplicateEmail(err)) throw new HttpError(409, EMAIL_TAKEN);
    throw err;
  }
  await sendVerification(user);

  // Give every new user a counter so the main screen works immediately.
  await Counter.create({ userId: user._id, name: 'My counter' });

  setAuthCookie(res, user);
  res.status(201).json({ user: user.toPublic() });
}

/** POST /api/auth/login */
export async function login(req, res) {
  const { email, password, remember } = req.valid.body;
  const user = await User.findOne({ email }).select('+passwordHash');

  if (!user) {
    await bcrypt.compare(password, await getDummyHash());
    throw new HttpError(401, 'Incorrect email or password');
  }
  if (!(await user.verifyPassword(password))) {
    throw new HttpError(401, 'Incorrect email or password');
  }

  setAuthCookie(res, user, { remember });
  res.json({ user: user.toPublic() });
}

/** POST /api/auth/logout – this device only. */
export function logout(_req, res) {
  clearAuthCookie(res);
  res.json({ ok: true });
}

/** POST /api/auth/logout-all – every device, including this one. */
export async function logoutAll(req, res) {
  req.user.revokeAllSessions();
  await req.user.save();
  clearAuthCookie(res);
  res.json({ ok: true });
}

/** GET /api/auth/me */
export function me(req, res) {
  res.json({ user: req.user.toPublic() });
}

/** PATCH /api/auth/me – update display name and/or timezone. */
export async function updateMe(req, res) {
  const { name, timezone, currency } = req.valid.body;
  if (name !== undefined) req.user.name = name;
  if (timezone !== undefined) req.user.timezone = timezone;
  if (currency !== undefined) {
    // Only currencies we can actually convert to (when the rates are reachable).
    try {
      const { rates } = await getRates();
      if (!rates[currency]) {
        throw new HttpError(400, `“${currency}” isn’t a currency we have rates for`, [
          { field: 'currency', message: 'Unknown currency' },
        ]);
      }
    } catch (err) {
      if (err.status === 400) throw err; // unknown code; a 503 (rates down) still lets you save it
    }
    req.user.currency = currency;
  }
  await req.user.save();
  res.json({ user: req.user.toPublic() });
}

/**
 * POST /api/auth/forgot-password  { email }
 * Emails a single-use reset link. Always answers the same way.
 */
export async function forgotPassword(req, res) {
  const { email } = req.valid.body;
  const user = await User.findOne({ email });

  if (user) {
    // Earlier links (up to the last few) keep working, so a second request
    // while the first email is slow to arrive doesn't break the first link.
    const token = await User.addResetToken(user._id, env.RESET_TOKEN_TTL_MINUTES);
    const link = `${env.appUrl}/reset-password?token=${token}`;
    sendMailInBackground({
      to: user.email,
      ...resetPasswordEmail({ name: user.name, link, minutes: env.RESET_TOKEN_TTL_MINUTES }),
    });
  }

  res.json({ ok: true, message: FORGOT_PASSWORD_MESSAGE });
}

/**
 * POST /api/auth/reset-password  { token, password }
 * Sets a new password, burns the token and logs out every device.
 * The user then logs in with the new password.
 */
export async function resetPassword(req, res) {
  const { token, password } = req.valid.body;

  // Atomically claim the token and cancel EVERY outstanding link in the same
  // step, so a link works only once – even if submitted twice at the same moment.
  const user = await User.findOneAndUpdate(
    { resetTokens: { $elemMatch: { hash: hashResetToken(token), expires: { $gt: new Date() } } } },
    { $unset: { resetTokens: 1 } },
    { returnDocument: 'after' }
  ).select('+passwordHash');
  if (!user) throw new HttpError(400, INVALID_RESET_LINK);

  await user.setPassword(password);
  user.revokeAllSessions();
  // They opened a link sent to this address, so it's clearly theirs.
  user.emailVerified = true;
  await user.save();

  // Whatever session this browser had is now invalid; remove its cookie.
  clearAuthCookie(res);
  sendMailInBackground({ to: user.email, ...passwordChangedEmail({ name: user.name, appUrl: env.appUrl }) });
  res.json({ ok: true, message: 'Your password has been reset. You can now log in with your new password.' });
}

/**
 * PATCH /api/auth/change-password  { currentPassword, newPassword }
 * For logged-in users. Logs out all OTHER devices; this one stays logged in.
 */
export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.valid.body;
  const user = await User.findById(req.user._id).select('+passwordHash');

  // 400 (not 401) so the app doesn't treat a typo as "session expired".
  if (!(await user.verifyPassword(currentPassword))) {
    throw new HttpError(400, 'Current password is incorrect', [
      { field: 'currentPassword', message: 'Current password is incorrect' },
    ]);
  }

  await user.setPassword(newPassword);
  user.clearResetToken(); // an old "forgot password" link must not work any more
  user.revokeAllSessions();
  await user.save();

  // Re-issue this device's cookie with the new token version.
  setAuthCookie(res, user, { remember: req.authToken?.r !== 0 });
  sendMailInBackground({ to: user.email, ...passwordChangedEmail({ name: user.name, appUrl: env.appUrl }) });
  res.json({ ok: true, user: user.toPublic() });
}

// ---------------------------------------------------------------------------
// Email verification & change email
// ---------------------------------------------------------------------------

/**
 * POST /api/auth/verify-email  { token }
 * Opened from the emailed link (works whether or not you're logged in).
 *  - Normal case: marks the email as confirmed.
 *  - Email change: the pending email becomes the account email.
 */
export async function verifyEmail(req, res) {
  const user = await User.findOneAndUpdate(
    { verifyTokenHash: hashResetToken(req.valid.body.token), verifyTokenExpires: { $gt: new Date() } },
    { $unset: { verifyTokenHash: 1, verifyTokenExpires: 1 } },
    { returnDocument: 'after' }
  );
  if (!user) throw new HttpError(400, INVALID_VERIFY_LINK);

  if (user.pendingEmail) {
    const oldEmail = user.email;
    const newEmail = user.pendingEmail;
    if (await User.exists({ email: newEmail, _id: { $ne: user._id } })) {
      user.pendingEmail = undefined;
      await user.save();
      throw new HttpError(409, 'That email is now used by another account, so your email was not changed.');
    }
    user.email = newEmail;
    user.pendingEmail = undefined;
    user.emailVerified = true;
    user.clearResetToken(); // a reset link sent to the old address must stop working
    try {
      await user.save();
    } catch (err) {
      if (isDuplicateEmail(err)) {
        throw new HttpError(409, 'That email is now used by another account, so your email was not changed.');
      }
      throw err;
    }
    sendMailInBackground({ to: oldEmail, ...emailChangedEmail({ name: user.name, newEmail, appUrl: env.appUrl }) });
    return res.json({ ok: true, changed: true, email: newEmail, message: `Your email is now ${newEmail}.` });
  }

  user.emailVerified = true;
  await user.save();
  res.json({ ok: true, changed: false, email: user.email, message: 'Thanks! Your email is confirmed.' });
}

/** POST /api/auth/resend-verification – send the confirmation link again. */
export async function resendVerification(req, res) {
  if (req.user.emailVerified && !req.user.pendingEmail) {
    throw new HttpError(400, 'Your email is already confirmed');
  }
  await sendVerification(req.user);
  res.json({ ok: true, message: `We sent a new link to ${req.user.pendingEmail || req.user.email}.` });
}

/**
 * POST /api/auth/change-email  { newEmail, password }
 * Sends a link to the NEW address; the email changes when it's clicked.
 */
export async function changeEmail(req, res) {
  const { newEmail, password } = req.valid.body;
  const user = await User.findById(req.user._id).select('+passwordHash');

  if (!(await user.verifyPassword(password))) {
    throw new HttpError(400, 'Password is incorrect', [{ field: 'password', message: 'Password is incorrect' }]);
  }
  if (newEmail === user.email) {
    throw new HttpError(400, 'That’s already your email', [{ field: 'newEmail', message: 'That’s already your email' }]);
  }
  if (await User.exists({ email: newEmail })) {
    throw new HttpError(409, EMAIL_TAKEN, [{ field: 'newEmail', message: EMAIL_TAKEN }]);
  }

  user.pendingEmail = newEmail;
  await sendVerification(user);
  res.json({
    ok: true,
    user: user.toPublic(),
    message: `We sent a link to ${newEmail}. Your email changes when you click it.`,
  });
}

/** DELETE /api/auth/change-email – cancel a pending email change. */
export async function cancelEmailChange(req, res) {
  if (req.user.pendingEmail) {
    req.user.pendingEmail = undefined;
    // The outstanding link was for the new address; make sure it can't be used.
    req.user.clearVerifyToken();
    await req.user.save();
  }
  res.json({ ok: true, user: req.user.toPublic() });
}

// ---------------------------------------------------------------------------
// Delete account
// ---------------------------------------------------------------------------

/**
 * DELETE /api/auth/me  { password }
 * Permanently deletes the user, their counters and every daily count.
 */
export async function deleteAccount(req, res) {
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!(await user.verifyPassword(req.valid.body.password))) {
    throw new HttpError(400, 'Password is incorrect', [{ field: 'password', message: 'Password is incorrect' }]);
  }

  // Delete the user first so every open session stops working immediately
  // (requireAuth looks the user up on each request).
  await User.deleteOne({ _id: user._id });
  await DailyCount.deleteMany({ userId: user._id });
  await Counter.deleteMany({ userId: user._id });

  clearAuthCookie(res);
  sendMailInBackground({ to: user.email, ...accountDeletedEmail({ name: user.name }) });
  res.json({ ok: true });
}
