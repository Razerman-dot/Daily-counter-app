import crypto from 'node:crypto';
import mongoose from 'mongoose';

/** Counting keys look like "dck_" + 32 URL-safe characters (192 random bits). */
export const COUNTING_KEY_PATTERN = /^dck_[A-Za-z0-9_-]{32}$/;

/** SHA-256 of a counting key. Only this hash is stored, never the key itself. */
export const hashCountingKey = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');

/**
 * A named thing the user counts ("Push-ups", "Customers served", ...).
 * Each counter has its own independent daily history (see DailyCount).
 */
const counterSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 50 },
    // Optional pay per count, in US dollars (e.g. 0.07 per application).
    rate: { type: Number, min: 0, max: 10000 },

    // "Counting key": lets another app (e.g. the Chrome extension) add to THIS
    // counter only, without logging in. Hash only; the key is shown once.
    keyHash: { type: String, select: false },
    keyCreatedAt: { type: Date },
    keyLastUsedAt: { type: Date },
  },
  { timestamps: true }
);

counterSchema.index({ keyHash: 1 }, { unique: true, sparse: true });

/** Create (or replace) this counter's counting key. Returns the raw key once. Caller must save(). */
counterSchema.methods.issueKey = function issueKey() {
  const key = `dck_${crypto.randomBytes(24).toString('base64url')}`;
  this.keyHash = hashCountingKey(key);
  this.keyCreatedAt = new Date();
  this.keyLastUsedAt = undefined;
  return key;
};

/** Turn the counting key off. Caller must save(). */
counterSchema.methods.revokeKey = function revokeKey() {
  this.keyHash = undefined;
  this.keyCreatedAt = undefined;
  this.keyLastUsedAt = undefined;
};

counterSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    name: this.name,
    rate: this.rate ?? null,
    // Never the key itself – just whether one exists and when it was last used.
    key: this.keyCreatedAt ? { createdAt: this.keyCreatedAt, lastUsedAt: this.keyLastUsedAt ?? null } : null,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const Counter = mongoose.models.Counter || mongoose.model('Counter', counterSchema);
