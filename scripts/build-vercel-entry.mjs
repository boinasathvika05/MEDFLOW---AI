// Bundles api-entry/vercel.ts and all its dependencies into one api/index.js.
// Fully bundling avoids Vercel's CJS loader failing on ESM-only packages (jose via jwks-rsa).
import { build } from 'esbuild';
await build({
  entryPoints: ['api-entry/vercel.ts'],
  outfile: 'api/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  mainFields: ['module', 'main'],
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  external: ['vite', 'lightningcss', '@tailwindcss/vite', 'esbuild', 'fsevents', 'tsx'],
  logLevel: 'info',
});
