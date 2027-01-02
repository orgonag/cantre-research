import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import type { ManifestTransform } from 'workbox-build';
import { cspPlugin } from './csp-plugin.js';
import { licencesPlugin } from './licenses-plugin.js';

const source = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

/** The short commit id shown in About. A copy of the source without git still builds. */
function buildId(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

/** Adds the SHA-384 of the built index.html to its entry in the service worker's list. */
const withPageIntegrity: ManifestTransform = (entries) => {
  const page = createHash('sha384').update(readFileSync(source('./dist/index.html')));
  const integrity = `sha384-${page.digest('base64')}`;
  return {
    manifest: entries.map((e) => (e.url === 'index.html' ? { ...e, integrity } : e)),
    warnings: [],
  };
};

/**
 * Build config for the phone app.
 *
 * `@cantre/core` and `@cantre/data-client` are imported by package name and resolved to their
 * TypeScript source (the same mapping tsconfig `paths` and the data-client tests use), so a
 * clean checkout builds with `npm run -w app build` and no earlier build step.
 *
 * `base: './'` keeps every asset URL relative, so the app works from any path on a static host,
 * for example in a local preview. The public site is built with `--base /cantre-research/` instead
 * (.github/workflows/deploy.yml), and CI runs the browser tests on that build.
 *
 * Service worker (vite-plugin-pwa, Workbox `generateSW`): it stores the WHOLE APP on the first
 * visit, the page, its script and style, the map library and the icons, so that one visit is
 * enough to open the app and its map offline (ruling R38; before, the map library was left to a
 * run-time cache, which a slow first visit missed and every release deleted). It
 * does not store the data. The manifest, the snapshot and the asset-details file are fetched and
 * stored by the data client in Cache Storage (`cantre-data-<datasetVersion>`), which verifies
 * them against their hashes first; a second copy here would bypass that. Rules, checked by
 * scripts/check-site.mjs on the folder that is published, and in a browser by e2e/release.spec.ts
 * and e2e/privacy.spec.ts:
 * - Every file of the app is in the precache list, and nothing under `data/`.
 * - No runtime caching of any URL, and none of any other host (the basemap tiles are not stored
 *   by this app). Nothing the user did, and no position, is ever in a cached URL.
 * - One file: `inlineWorkboxRuntime`. With the runtime in a second file, one dropped request
 *   left an installed worker that stored nothing, until the next release. Now a dropped request
 *   fails the installation, and the browser tries again at the next start.
 * - index.html is stored only if it is the page this worker was built with (`integrity`). A host
 *   can serve the old page beside the new worker for some minutes after a deployment; stored
 *   together they would open as a blank page.
 * - `registerType: 'prompt'`: a new release waits until the user asks for it or every window of
 *   the app is closed, so the page is never swapped (and the route lock never lost) in the
 *   middle of a session. The app registers the worker and shows the notice itself
 *   (src/logic/appUpdate.ts), so `injectRegister` is off. Do not enable `skipWaiting`.
 */
export default defineConfig({
  base: './',
  define: { __BUILD_ID__: JSON.stringify(buildId()) },
  resolve: {
    alias: {
      '@cantre/core': source('../packages/core/src/index.ts'),
      '@cantre/data-client': source('../packages/data-client/src/index.ts'),
    },
  },
  // Preact's automatic JSX runtime (no React shim, no extra preset dependency).
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  // The maplibre-gl chunk (about 1 MB raw) has its own line in the size gate, outside the 300 kB
  // shell budget, so the default 500 kB chunk warning is raised above it.
  build: { target: 'es2023', sourcemap: false, chunkSizeWarningLimit: 1200 },
  plugins: [
    cspPlugin(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.png'],
      manifest: {
        name: 'Subdivision & Milepost Finder | CANtre',
        short_name: 'CANTRE',
        description:
          'Explore Canadian railway subdivisions and estimated mileposts with or without GPS. Research only. ' +
          'Explorez les subdivisions ferroviaires canadiennes et les points milliaires estimés, avec ou sans GPS. ' +
          'Pour la recherche uniquement.',
        lang: 'en',
        start_url: './',
        scope: './',
        display: 'standalone',
        theme_color: '#0b4f9e',
        background_color: '#ffffff',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{html,js,mjs,css,png,webmanifest,txt}'],
        globIgnores: ['**/data/**'],
        manifestTransforms: [withPageIntegrity],
        inlineWorkboxRuntime: true,
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/\/data\//],
        cleanupOutdatedCaches: true,
        // The first worker takes charge of the page that installed it.
        clientsClaim: true,
        // Removes the map library's run-time cache that releases up to December 2026 made.
        importScripts: ['sw-cleanup.js'],
      },
    }),
    // Must stay AFTER VitePWA: its closeBundle step reads the service worker VitePWA writes.
    // Writes third-party-licenses.txt (name, version, licence text of every shipped package,
    // including the Workbox modules found in sw.js).
    licencesPlugin(),
  ],
});
