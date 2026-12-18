import { Router } from 'express';
import * as auth from '../controllers/authController.js';
import { requireAuth } from '../middleware/auth.js';
import { authLimiter, emailLimiter, loginEmailLimiter, passwordResetLimiter, resetEmailLimiter } from '../middleware/security.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../utils/http.js';
import {
  changeEmailBody,
  changePasswordBody,
  deleteAccountBody,
  forgotPasswordBody,
  loginBody,
  registerBody,
  resetPasswordBody,
  updateMeBody,
  verifyEmailBody,
} from '../validators/schemas.js';

const router = Router();

router.post('/register', authLimiter, validate({ body: registerBody }), asyncHandler(auth.register));
router.post('/login', authLimiter, loginEmailLimiter, validate({ body: loginBody }), asyncHandler(auth.login));
router.post('/logout', auth.logout);
router.post('/logout-all', requireAuth, asyncHandler(auth.logoutAll));
router.get('/me', requireAuth, auth.me);
router.patch('/me', requireAuth, validate({ body: updateMeBody }), asyncHandler(auth.updateMe));

// Password management
router.post('/forgot-password', passwordResetLimiter, resetEmailLimiter, validate({ body: forgotPasswordBody }), asyncHandler(auth.forgotPassword));
router.post('/reset-password', authLimiter, validate({ body: resetPasswordBody }), asyncHandler(auth.resetPassword));
router.patch(
  '/change-password',
  authLimiter,
  requireAuth,
  validate({ body: changePasswordBody }),
  asyncHandler(auth.changePassword)
);

// Email verification, change email, delete account
router.post('/verify-email', authLimiter, validate({ body: verifyEmailBody }), asyncHandler(auth.verifyEmail));
router.post('/resend-verification', emailLimiter, requireAuth, asyncHandler(auth.resendVerification));
router.post('/change-email', authLimiter, emailLimiter, requireAuth, validate({ body: changeEmailBody }), asyncHandler(auth.changeEmail));
router.delete('/change-email', requireAuth, asyncHandler(auth.cancelEmailChange));
router.delete('/me', authLimiter, requireAuth, validate({ body: deleteAccountBody }), asyncHandler(auth.deleteAccount));

export default router;
