import { Router } from 'express';
import * as hook from '../controllers/hookController.js';
import { hookLimiter } from '../middleware/security.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/http.js';
import { hookCountBody } from '../validators/schemas.js';

/**
 * Key-authenticated API for other apps. No cookies are involved, so these
 * routes don't need the X-Requested-With CSRF header.
 */
const router = Router();

// helmet sends "Cross-Origin-Resource-Policy: same-origin" by default; these
// responses are read by the Chrome extension (a different origin), so allow it.
// They're protected by the key, not by where the request comes from.
router.use((_req, res, next) => {
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
});
router.use(hookLimiter, hook.requireCountingKey);
router.get('/status', asyncHandler(hook.status));
router.post('/count', validate({ body: hookCountBody }), asyncHandler(hook.count));

export default router;
