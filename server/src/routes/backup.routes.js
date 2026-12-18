import express, { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { restoreLimiter } from '../middleware/security.js';
import { exportUser, restoreUser } from '../services/userBackup.js';
import { todayInTz } from '../utils/date.js';
import { asyncHandler } from '../utils/http.js';

const router = Router();
router.use(requireAuth);

/** GET /api/backup – all my counters and days as a JSON file. */
router.get('/', asyncHandler(async (req, res) => {
  const file = await exportUser(req.user);
  res.set({
    'Content-Disposition': `attachment; filename="daily-counter-backup-${todayInTz(req.user.timezone)}.json"`,
    'Cache-Control': 'no-store',
  });
  res.json(file);
}));

/** POST /api/backup/restore[?dryRun=1] – body: the downloaded file. Larger body allowed, after login. */
router.post('/restore', restoreLimiter, express.json({ limit: '6mb' }), asyncHandler(async (req, res) => {
  res.json(await restoreUser(req.user, req.body, { dryRun: req.query.dryRun === '1' }));
}));

export default router;
