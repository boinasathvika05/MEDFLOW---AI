import 'dotenv/config';
import express, { type Express } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { ENV } from './server/config/env';
import {
  createAuthMiddleware,
  ensureFirebaseAdminInitialized,
  type AuthMiddlewareDeps,
} from './server/middleware/auth';
import { createAiRouter } from './server/routes/aiRoutes';
import { createAuthRouter } from './server/routes/authRoutes';
import { createClinicalRouter } from './server/routes/clinicalRoutes';
import { createHealthRouter } from './server/routes/healthRoutes';
import { createMedicalRecordsRouter } from './server/routes/medicalRecordsRoutes';
import { createPharmacyRouter } from './server/routes/pharmacyRoutes';
import { createPlatformRouter } from './server/routes/platformRoutes';
import { createWorkspaceRouter } from './server/routes/workspaceRoutes';
import { logStructured, requestIdMiddleware } from './server/utils/logger';
import {
  corsMiddleware,
  createRateLimiter,
  safeErrorHandler,
  securityHeadersMiddleware,
} from './server/utils/security';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp(authDeps?: AuthMiddlewareDeps): Express {
  ensureFirebaseAdminInitialized();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Core security, request correlation, CORS, and JSON body parsing
  app.use(requestIdMiddleware);
  app.use(securityHeadersMiddleware);
  app.use(corsMiddleware);
  app.use(express.json({ limit: '15mb' }));

  // Global sliding-window rate limit for API endpoints
  const globalApiLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 240,
    keyPrefix: 'api-global',
  });
  app.use('/api', globalApiLimiter);

  const auth = createAuthMiddleware(authDeps);

  // Mount domain routers
  app.use(createHealthRouter());
  app.use(createAuthRouter(auth));
  app.use(createWorkspaceRouter(auth));
  app.use(createPlatformRouter(auth));
  app.use(createClinicalRouter(auth));
  app.use(createPharmacyRouter(auth));
  app.use(createMedicalRecordsRouter(auth));
  app.use(createAiRouter(auth));

  // Unmatched API routes return clean JSON 404 (never fall through to SPA HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(safeErrorHandler);

  return app;
}

async function startServer(): Promise<void> {
  const app = createApp();
  const port = ENV.PORT;

  if (!ENV.IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    logStructured('info', 'mediflow_server_listening', {
      port,
      environment: ENV.IS_PRODUCTION ? 'production' : 'development',
    });
  });
}

// Start HTTP server only when executed directly (allows createApp() to be imported in tests)
const isDirectEntry =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;

if (isDirectEntry) {
  startServer().catch((err) => {
    logStructured('error', 'mediflow_server_start_failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}
