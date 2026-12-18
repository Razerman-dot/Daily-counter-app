/**
 * Express application factory (no network listening here, so tests can
 * import it and drive it with supertest).
 */
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import authRoutes from './routes/auth.routes.js';
import counterRoutes from './routes/counter.routes.js';
import hookRoutes from './routes/hook.routes.js';
import backupRoutes from './routes/backup.routes.js';
import { requireAuth } from './middleware/auth.js';
import { getRates } from './services/rates.js';
import { apiLimiter, requireAjaxHeader } from './middleware/security.js';
import { errorHandler, notFound } from './middleware/errors.js';

/**
 * Apache "combined" log format WITHOUT the Referer header. The referer of
 * requests from /reset-password?token=… or /verify-email?token=… would put
 * one-time secret links into the logs. (API URLs themselves never carry them:
 * tokens are always sent in the request body.)
 */
const LOG_FORMAT = ':remote-addr - [:date[clf]] ":method :url HTTP/:http-version" :status :res[content-length] - :response-time ms ":user-agent"';

export function createApp() {
  const app = express();

  // Trust exactly the proxies we sit behind (Render = 1 hop; Vercel's /api
  // rewrite adds another). Needed so rate limiting sees each visitor's real
  // IP instead of the proxy's, and for Secure cookies over proxied HTTPS.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        // Allow non-browser clients (curl, health checks) which send no Origin.
        if (!origin || env.clientOrigins.includes(origin)) return cb(null, true);
        return cb(null, false);
      },
      credentials: true, // allow the auth cookie
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'X-Requested-With'],
      exposedHeaders: ['Content-Disposition'],
      maxAge: 600,
    })
  );
  // Small bodies everywhere, except restoring a backup (parsed after login there).
  const smallJson = express.json({ limit: '10kb' });
  app.use((req, res, next) => (req.path === '/api/backup/restore' ? next() : smallJson(req, res, next)));
  app.use(cookieParser());
  if (!env.isTest) app.use(morgan(env.isProd ? LOG_FORMAT : 'dev'));

  // Health check (used by Render/Railway). Reports DB connectivity.
  app.get('/api/health', (_req, res) => {
    const dbUp = mongoose.connection.readyState === 1;
    res.status(dbUp ? 200 : 503).json({ ok: dbUp, uptime: process.uptime() });
  });

  // Other apps (Chrome extension) count with a key instead of the login
  // cookie, so they skip the cookie-only CSRF check below.
  app.use('/api/hook', hookRoutes);

  app.use('/api', apiLimiter, requireAjaxHeader);
  app.use('/api/auth', authRoutes);
  app.use('/api/counters', counterRoutes);
  app.use('/api/backup', backupRoutes);
  // Exchange rates for showing earnings in your own currency (cached hourly).
  app.get('/api/rates', requireAuth, (req, res, next) =>
    getRates()
      .then((r) => res.set('Cache-Control', 'private, max-age=600').json(r))
      .catch(next)
  );

  app.use('/api', notFound);
  app.use(errorHandler);
  return app;
}
