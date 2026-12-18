import mongoose from 'mongoose';

/**
 * ONE document per (user, counter, calendar day).
 *
 * `date` is the day key "YYYY-MM-DD" in the *user's* timezone at the moment
 * the count happened. Storing a string (not a Date) makes the day boundary
 * explicit and immune to server timezone / DST surprises.
 */
const dailyCountSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    counterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Counter', required: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    count: { type: Number, required: true, default: 0, min: 0 },
    // Pay per count ($) that applied on this day, copied from the counter when
    // the day is counted. Changing the rate later doesn't rewrite past days.
    // Missing on days counted before a rate was set (the counter's rate is used).
    rate: { type: Number, min: 0 },
    // Ids of the latest taps, so a tap sent twice (lost reply) counts once.
    ops: { type: [String], select: false, default: undefined },
  },
  { timestamps: true }
);

// The heart of the data model: at most one record per user/counter/day.
// Combined with atomic upserts this makes concurrent taps safe.
dailyCountSchema.index({ userId: 1, counterId: 1, date: 1 }, { unique: true });

export const DailyCount = mongoose.models.DailyCount || mongoose.model('DailyCount', dailyCountSchema);
