import 'dotenv/config';
import express, { type Express } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createOwnerEntryGate, withOwnerFlags } from './server/middleware/ownerEntry';
import { startAuditChainWatchdog } from './server/services/auditWatchdog';
import { createAppCheckMiddleware } from './server/middleware/appCheck';
import { ENV, assertProductionSecurityConfig } from './server/config/env';
import {
  createAuthMiddleware,
  ensureFirebaseAdminInitialized,
  type AuthMiddlewareDeps,
} from './server/middleware/auth';
import { createAiRouter } from './server/routes/aiRoutes';
import { createAnalyticsAndControlCenterRouter } from './server/routes/analyticsRoutes';
import { createAuthRouter } from './server/routes/authRoutes';
import { createClinicalRouter } from './server/routes/clinicalRoutes';
import { createDemoRouter } from './server/routes/demoRoutes';
import { createHealthRouter } from './server/routes/healthRoutes';
import { createMedicalRecordsRouter } from './server/routes/medicalRecordsRoutes';
import { createNavigationRouter } from './server/routes/navigationRoutes';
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
  // Small default body limit; only the base64 document-upload route gets a larger cap.
  const smallJson = express.json({ limit: '100kb' });
  const uploadJson = express.json({ limit: '15mb' });
  const UPLOAD_PATH = new RegExp(
    '^/api/(platform/documents/upload|medical-records/upload|hospitals/[^/]+/branches/[^/]+/(pharmacy/prescriptions/upload|navigation/(floors|nodes)))/?$'
  );
  app.use((req, res, next) => (UPLOAD_PATH.test(req.path) ? uploadJson(req, res, next) : smallJson(req, res, next)));

  // Global sliding-window rate limit for API endpoints
  const globalApiLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 240,
    keyPrefix: 'api-global',
  });
  app.use('/api', globalApiLimiter);
  app.use('/api', createAppCheckMiddleware());

  const auth = createAuthMiddleware(authDeps);

  // Mount domain routers
  app.use(createHealthRouter(auth));
  app.use(createDemoRouter());
  app.use(createAuthRouter(auth));
  app.use(createWorkspaceRouter(auth));
  app.use(createPlatformRouter(auth));
  app.use(createAnalyticsAndControlCenterRouter(auth));
  app.use(createNavigationRouter(auth));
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
  assertProductionSecurityConfig();
  const app = createApp();
  const port = ENV.PORT;

  if (!ENV.IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });

    // Secret owner entrance (no-op unless SUPER_ADMIN_LOGIN_PATH is set)
    app.use(
      createOwnerEntryGate(async (req) => {
        const raw = fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf-8');
        return vite.transformIndexHtml(req.originalUrl, raw);
      })
    );
    app.use(vite.middlewares);

    // Serve the separately deployable MediFlow Control Center frontend at /control-center
    app.get(['/control-center', '/control-center/*'], async (req, res, next) => {
      try {
        const htmlPath = path.resolve(__dirname, 'control-center.html');
        const raw = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, raw);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });

    // Main MediFlow Hospital & Patient SPA
    app.get('*', async (req, res, next) => {
      try {
        const htmlPath = path.resolve(__dirname, 'index.html');
        const raw = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = withOwnerFlags(await vite.transformIndexHtml(req.originalUrl, raw), false);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const readIndex = async () => fs.readFileSync(path.join(distPath, 'index.html'), 'utf-8');
    // Secret owner entrance must run before static files / SPA fallback (no-op unless SUPER_ADMIN_LOGIN_PATH is set)
    app.use(createOwnerEntryGate(readIndex));
    app.use(express.static(distPath, { index: false }));

    app.get(['/control-center', '/control-center/*'], (_req, res) => {
      res.sendFile(path.join(distPath, 'control-center.html'));
    });

    app.get('*', async (_req, res, next) => {
      try {
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(withOwnerFlags(await readIndex(), false));
      } catch (err) {
        next(err);
      }
    });
  }

  startAuditChainWatchdog();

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
