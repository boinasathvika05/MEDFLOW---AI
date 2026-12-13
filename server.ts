import 'dotenv/config';
import express, { type Express } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  createControlCenterGate,
  createOwnerEntryGate,
  createOwnerKnockRouter,
  withOwnerFlags,
} from './server/middleware/ownerEntry';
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
import { createCareOperationsRouter } from './server/routes/careOperationsRoutes';
import { createDiagnosticsRouter } from './server/routes/diagnosticsRoutes';
import { createInvitesRouter } from './server/routes/invitesRoutes';
import { createFeaturesRouter } from './server/routes/featuresRoutes';
import { createTourRouter } from './server/routes/tourRoutes';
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
    '^/api/(hospitals/[^/]+/(logo|gallery)|patients/[^/]+/avatar)/?$'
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
  app.use('/api', createAppCheckMiddleware());

  const auth = createAuthMiddleware(authDeps);

  // Mount domain routers
  app.use(createHealthRouter(auth));
  app.use(createDemoRouter());
  app.use(createOwnerKnockRouter());
  app.use(createAuthRouter(auth));
  app.use(createWorkspaceRouter(auth));
  app.use(createPlatformRouter(auth));
  app.use(createAnalyticsAndControlCenterRouter(auth));
  app.use(createNavigationRouter(auth));
  app.use(createClinicalRouter(auth));
  app.use(createPharmacyRouter(auth));
  app.use(createCareOperationsRouter(auth));
  app.use(createDiagnosticsRouter(auth));
  app.use(createInvitesRouter(auth));
  app.use(createFeaturesRouter(auth));
  app.use(createTourRouter(auth));
  app.use(createMedicalRecordsRouter(auth));
  app.use(createAiRouter(auth));

  // Unmatched API routes return clean JSON 404 (never fall through to SPA HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(safeErrorHandler);

  return app;
}

/**
 * Production static + SPA serving, shared by the long-running server and the Vercel function.
 * Owner entrance / control-center gates run before static files and the SPA fallback.
 */
export function attachProductionStatic(app: Express): void {
  const candidates = [
    path.resolve(process.cwd(), 'dist'),
    path.resolve(__dirname, 'dist'),
    path.resolve(__dirname, '..', 'dist'),
  ];
  const distPath = candidates.find((p) => fs.existsSync(path.join(p, 'index.html'))) ?? candidates[0];
  const readIndex = async () => fs.readFileSync(path.join(distPath, 'index.html'), 'utf-8');
  // Secret owner entrance must run before static files / SPA fallback (no-op unless SUPER_ADMIN_LOGIN_PATH is set)
  app.use(createOwnerEntryGate(readIndex));
  // Hashed build assets are immutable: let a CDN cache them (needed when served from a function)
  app.use('/assets', (_req, res, next) => {
    res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
    next();
  });
  app.use(express.static(distPath, { index: false, maxAge: '1h' }));

  app.get(['/control-center', '/control-center/*'], createControlCenterGate(), (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(distPath, 'control-center.html'));
  });

  app.get('*', async (_req, res, next) => {
    try {
      res
        .status(200)
        .set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        .end(withOwnerFlags(await readIndex(), false));
    } catch (err) {
      next(err);
    }
  });
}

async function startServer(): Promise<void> {
  assertProductionSecurityConfig();
  const app = createApp();
  const httpServer = http.createServer(app);
  const port = ENV.PORT;

  if (!ENV.IS_PRODUCTION) {
    // HMR websocket cannot traverse hosted preview proxies (Cloud Run / AI Studio) -> disable there.
    const hmrDisabled = process.env.DISABLE_HMR === 'true' || Boolean(process.env.K_SERVICE);
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        watch: hmrDisabled ? null : {},
      },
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
    app.get(['/control-center', '/control-center/*'], createControlCenterGate(), async (req, res, next) => {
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
        const transformed = withOwnerFlags(await vite.transformIndexHtml(req.originalUrl, raw), false);
        res.status(200).set({ 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });
  } else {
    attachProductionStatic(app);
  }

  startAuditChainWatchdog();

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
