// Bundles api-entry/vercel.ts into api/index.js (node_modules stay external so Vercel traces them).
import { build } from 'esbuild';
await build({
  entryPoints: ['api-entry/vercel.ts'],
  outfile: 'api/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  logLevel: 'info',
});
