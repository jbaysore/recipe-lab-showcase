import { config as loadDotenv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { normalizeBasePath } from '@recipe-lab/shared';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
loadDotenv({ path: path.join(root, '.env') });

const isDemo = process.env.RECIPE_LAB_DEMO === '1';

function viteBase(command: 'build' | 'serve') {
  // Dev stays at `/` for convenience. Production Funnel uses RECIPE_LAB_BASE_PATH.
  if (command === 'serve') return '/';
  const normalized = normalizeBasePath(process.env.RECIPE_LAB_BASE_PATH);
  return normalized ? `${normalized}/` : '/';
}

export default defineConfig(({ command }) => {
  const base = viteBase(command);
  const basePath = normalizeBasePath(base);
  const apiDeny = basePath ? new RegExp(`^${basePath}/api/`) : /^\/api\//;
  const ocrPrefix = basePath ? `${basePath}/ocr/` : '/ocr/';

  return {
    base,
    define: {
      'import.meta.env.VITE_RECIPE_LAB_DEMO': JSON.stringify(isDemo ? '1' : '0'),
    },
    build: {
      outDir: isDemo ? 'dist-demo' : 'dist',
      emptyOutDir: true,
    },
    plugins: [
      react(),
      VitePWA({
        // Demo builds skip SW registration to avoid fighting Hub's iframe shell.
        disable: isDemo,
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg'],
        manifest: {
          name: isDemo ? 'Recipe Lab — Demo' : 'Recipe Lab',
          short_name: isDemo ? 'Recipe Demo' : 'Recipe Lab',
          description: isDemo
            ? 'Sandbox demo kitchen for a demo host.'
            : 'Your private recipe catalog and kitchen companion.',
          theme_color: '#1f211c',
          background_color: '#f4f0e5',
          display: 'standalone',
          start_url: base,
          scope: base,
          icons: [
            {
              src: `${base}icon.svg`.replace(/\/{2,}/g, '/'),
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any maskable',
            },
          ],
        },
        workbox: {
          globIgnores: ['**/ocr/**/*'],
          navigateFallbackDenylist: [apiDeny, /^\/api\//],
          runtimeCaching: [
            {
              urlPattern: ({ url }) =>
                url.pathname.startsWith(ocrPrefix) || url.pathname.startsWith('/ocr/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'local-ocr-assets',
                expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 365 },
              },
            },
            {
              urlPattern: ({ request }) => request.destination === 'image',
              handler: 'CacheFirst',
              options: {
                cacheName: 'recipe-images',
                expiration: { maxEntries: 250, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
          ],
        },
      }),
    ],
    server: {
      port: 5173,
      proxy: {
        '/api': 'http://localhost:3101',
      },
    },
  };
});
