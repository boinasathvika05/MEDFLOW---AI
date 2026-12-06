import 'dotenv/config';
import express, { type Express } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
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
  jsonComplexityMiddleware,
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
  // Small default body limit; only explicit document/asset upload routes get larger caps.
  const smallJson = express.json({ limit: '100kb' });
  const imageUploadJson = express.json({ limit: '8mb' });
  const uploadJson = express.json({ limit: '15mb' });
  const UPLOAD_PATH = new RegExp(
    '^/api/(platform/documents/upload|medical-records/upload|hospitals/[^/]+/branches/[^/]+/(pharmacy/prescriptions/upload|navigation/(floors|nodes)))/?$'
  );
  const IMAGE_ASSET_UPLOAD_PATH = new RegExp(
    '^/api/(hospitals/[^/]+/logo|patients/[^/]+/avatar)/?$'
  );
  app.use((req, res, next) => {
    if (UPLOAD_PATH.test(req.path)) return uploadJson(req, res, next);
    if (IMAGE_ASSET_UPLOAD_PATH.test(req.path)) return imageUploadJson(req, res, next);
    return smallJson(req, res, next);
  });
  app.use(jsonComplexityMiddleware({ maxDepth: 16, maxKeys: 2500, maxArrayLength: 500 }));

  // Never allow shared/browser proxies to cache API payloads (PHI / auth / operational data)
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Global sliding-window rate limit for API endpoints
  const globalApiLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 240,
    keyPrefix: 'api-global',
  });
  app.use('/api', globalApiLimiter);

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
  const httpServer = http.createServer(app);
  const port = ENV.PORT;

  if (!ENV.IS_PRODUCTION) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        watch: hmrDisabled ? null : {},
      },
      appType: 'custom',
    });

    app.use(vite.middlewares);

    // Serve the separately deployable MediFlow Control Center frontend at /control-center
    app.get(['/control-center', '/control-center/*'], async (req, res, next) => {
      try {
        const htmlPath = path.resolve(__dirname, 'control-center.html');
        const raw = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, raw);
        res.status(200).set({ 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });

    // Main MediFlow Hospital & Patient SPA
    app.get('*', async (req, res, next) => {
      try {
        const htmlPath = path.resolve(__dirname, 'index.html');
        const raw = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, raw);
        res.status(200).set({ 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath, { maxAge: '1h', setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-store');
      }
    } }));

    app.get(['/control-center', '/control-center/*'], (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(distPath, 'control-center.html'));
    });

    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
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
