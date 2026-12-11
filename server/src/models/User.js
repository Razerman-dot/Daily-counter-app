import crypto from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { DEFAULT_TIMEZONE, isValidTimeZone } from '../utils/date.js';

const BCRYPT_ROUNDS = 12;

/** SHA-256 of an emailed token (reset / verify). Only this hash is stored, never the token. */
export const hashResetToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    // Has the user clicked the link we emailed to `email`? (Not required to use
    // the app – the app just reminds them until they do.)
    emailVerified: { type: Boolean, default: false },
    // A requested new email. It only replaces `email` once the link sent to
    // this address is clicked, so a typo can never lock someone out.
    pendingEmail: { type: String, lowercase: true, trim: true, maxlength: 254 },
    // Email verification: SHA-256 hash of the emailed token + its expiry.
    verifyTokenHash: { type: String, select: false },
    verifyTokenExpires: { type: Date, select: false },
    // Never returned by default queries; must be explicitly selected.
    passwordHash: { type: String, required: true, select: false },
    passwordChangedAt: { type: Date },
    // Every login token carries this number. Bumping it (password change,
    // password reset, "log out of all devices") instantly invalidates every
    // existing session for this user.
    tokenVersion: { type: Number, default: 0 },
    // Password reset: SHA-256 hashes (never the tokens) of the most recent
    // emailed links, each with its own expiry. Keeping a few means asking for a
    // second email doesn't break the first one; using any of them clears all.
    resetTokens: {
      type: [{ _id: false, hash: { type: String, required: true }, expires: { type: Date, required: true } }],
      select: false,
      default: undefined,
    },
    // IANA timezone that defines where the user's "day" starts and ends.
    timezone: {
      type: String,
      default: DEFAULT_TIMEZONE,
      validate: { validator: isValidTimeZone, message: 'Invalid timezone' },
    },
    // Currency to ALSO show earnings in (they're always kept in US dollars).
    // ISO 4217 code, e.g. "NGN". "USD" = dollars only.
    currency: { type: String, default: 'USD', uppercase: true, match: /^[A-Z]{3}$/ },
  },
  { timestamps: true }
);

// Look up reset tokens quickly; sparse because most users have none.
userSchema.index({ 'resetTokens.hash': 1 }, { sparse: true });
userSchema.index({ verifyTokenHash: 1 }, { sparse: true });

/** Hash and set a new password. */
userSchema.methods.setPassword = async function setPassword(plain) {
  this.passwordHash = await bcrypt.hash(plain, BCRYPT_ROUNDS);
  if (!this.isNew) this.passwordChangedAt = new Date();
};

/** Constant-time password check. Requires passwordHash to be selected. */
userSchema.methods.verifyPassword = function verifyPassword(plain) {
  return bcrypt.compare(plain, this.passwordHash);
};

/** Log out every session (all devices) by invalidating their tokens. */
userSchema.methods.revokeAllSessions = function revokeAllSessions() {
  this.tokenVersion = (this.tokenVersion || 0) + 1;
};

/** How many recent reset links stay valid at once (oldest are dropped). */
export const MAX_ACTIVE_RESET_LINKS = 3;

/**
 * Create a reset link token and store its hash, keeping only the most recent
 * MAX_ACTIVE_RESET_LINKS. One atomic update, so it works whether or not
 * `resetTokens` was loaded and can't lose a link to a concurrent request.
 * Returns the raw token to put in the email.
 */
userSchema.statics.addResetToken = async function addResetToken(userId, ttlMinutes) {
  const token = crypto.randomBytes(32).toString('hex');
  const entry = { hash: hashResetToken(token), expires: new Date(Date.now() + ttlMinutes * 60 * 1000) };
  await this.updateOne(
    { _id: userId },
    { $push: { resetTokens: { $each: [entry], $slice: -MAX_ACTIVE_RESET_LINKS } } }
  );
  return token;
};

/** Create an email-verification token (for `pendingEmail` if set, else `email`). Caller must save(). */
userSchema.methods.createVerifyToken = function createVerifyToken(ttlHours) {
  const token = crypto.randomBytes(32).toString('hex');
  this.verifyTokenHash = hashResetToken(token);
  this.verifyTokenExpires = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
  return token;
};

userSchema.methods.clearVerifyToken = function clearVerifyToken() {
  this.verifyTokenHash = undefined;
  this.verifyTokenExpires = undefined;
};

/** Cancel every outstanding reset link. Caller must save(). */
userSchema.methods.clearResetToken = function clearResetToken() {
  this.resetTokens = undefined;
};

/** Public, safe representation sent to the client. */
userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    timezone: this.timezone,
    currency: this.currency || 'USD',
    emailVerified: !!this.emailVerified,
    pendingEmail: this.pendingEmail || null,
    passwordChangedAt: this.passwordChangedAt ?? null,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.models.User || mongoose.model('User', userSchema);
