/**
 * Vercel serverless entry. Serves the API and the built SPA from one Express app.
 * Fails closed: refuses to run in production with unsafe/missing configuration.
 */
import { createApp, attachProductionStatic } from '../server';
import { assertProductionSecurityConfig } from '../server/config/env';

assertProductionSecurityConfig();
const app = createApp();
attachProductionStatic(app);

export default app;
