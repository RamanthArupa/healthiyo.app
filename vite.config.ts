import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string };
let gitSha = 'dev';
try {
  gitSha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
} catch {
  // not a git checkout (or git unavailable): keep 'dev'
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version ?? '0.0.0'),
    __GIT_SHA__: JSON.stringify(gitSha),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: 'Healthiyo',
        short_name: 'Healthiyo',
        description: 'Is it right for everyone in your family? Scan a barcode or photograph a label.',
        id: '/',
        start_url: '/?source=pwa',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#006BDD',
        background_color: '#F5F8FC',
        categories: ['health', 'food', 'lifestyle'],
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        screenshots: [
          { src: 'screenshots/scan.png', sizes: '390x844', type: 'image/png', form_factor: 'narrow' },
          { src: 'screenshots/result.png', sizes: '390x844', type: 'image/png', form_factor: 'narrow' },
        ],
      },
      workbox: {
        // Precache the app shell; the service worker must never answer or cache /api calls.
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
        // The pitch deck is a static file, not part of the app shell.
        globIgnores: ['demo/**'],
        navigateFallbackDenylist: [/^\/api\//, /^\/demo\//],
        runtimeCaching: [],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
