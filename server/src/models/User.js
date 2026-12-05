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
    // Password reset: SHA-256 hash of the emailed token + its expiry.
    resetTokenHash: { type: String, select: false },
    resetTokenExpires: { type: Date, select: false },
    // IANA timezone that defines where the user's "day" starts and ends.
    timezone: {
      type: String,
      default: DEFAULT_TIMEZONE,
      validate: { validator: isValidTimeZone, message: 'Invalid timezone' },
    },
  },
  { timestamps: true }
);

// Look up reset tokens quickly; sparse because most users have none.
userSchema.index({ resetTokenHash: 1 }, { sparse: true });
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

/**
 * Create a single-use reset token. Returns the raw token (to email); only its
 * hash is kept on the document. Caller must save().
 */
userSchema.methods.createResetToken = function createResetToken(ttlMinutes) {
  const token = crypto.randomBytes(32).toString('hex');
  this.resetTokenHash = hashResetToken(token);
  this.resetTokenExpires = new Date(Date.now() + ttlMinutes * 60 * 1000);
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

userSchema.methods.clearResetToken = function clearResetToken() {
  this.resetTokenHash = undefined;
  this.resetTokenExpires = undefined;
};

/** Public, safe representation sent to the client. */
userSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    timezone: this.timezone,
    emailVerified: !!this.emailVerified,
    pendingEmail: this.pendingEmail || null,
    passwordChangedAt: this.passwordChangedAt ?? null,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.models.User || mongoose.model('User', userSchema);
