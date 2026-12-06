import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const RECAPTCHA_SITE_KEY_RE = /^6L[0-9A-Za-z_-]{38}$/;

function resolveEffectiveAppCheckSiteKey(): string | undefined {
  const procVal = (process.env.VITE_FIREBASE_APP_CHECK_SITE_KEY || '').trim();
  if (RECAPTCHA_SITE_KEY_RE.test(procVal)) return procVal;
  const envPath = path.resolve(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
    const dotEnvVal = (parsed.VITE_FIREBASE_APP_CHECK_SITE_KEY || '').trim();
    if (RECAPTCHA_SITE_KEY_RE.test(dotEnvVal)) return dotEnvVal;
  }
  return undefined;
}

export default defineConfig(() => {
  const effectiveAppCheckSiteKey = resolveEffectiveAppCheckSiteKey();
  return {
    ...(effectiveAppCheckSiteKey
      ? {
          define: {
            'import.meta.env.VITE_FIREBASE_APP_CHECK_SITE_KEY': JSON.stringify(
              effectiveAppCheckSiteKey
            ),
          },
        }
      : {}),
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      sourcemap: false,
      rollupOptions: {
        input: {
          main: path.resolve(__dirname, 'index.html'),
          controlCenter: path.resolve(__dirname, 'control-center.html'),
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
