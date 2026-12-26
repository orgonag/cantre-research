import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end, privacy and accessibility tests against the BUILT app (`npm run -w app build`
 * first). `e2e/server.mjs` serves `app/dist` and the data fixture `app/e2e/fixtures/data` as
 * `/data/`, with the `.gz` data files served as plain bytes (not `vite preview`, which adds
 * `Content-Encoding: gzip` and so breaks the data client's length and hash checks).
 *
 * Projects: desktop Chromium, Pixel 7 (Chromium, Android emulation) and iPhone 13. The iPhone
 * project uses the iPhone 13 viewport, scale, touch and user agent but runs on Chromium, and says
 * nothing about Safari engine behaviour. A separate safari-core project runs what a user does in
 * WebKit on macOS CI (closer to Safari than Linux WebKit). Neither emulation replaces
 * physical-device validation.
 */
/**
 * The same variables `e2e/server.mjs` reads: a port, to avoid a busy one, and the sub-path that
 * the app was built for. CI sets the second, to test the app as GitHub Pages serves it.
 */
const PORT = process.env['CANTRE_E2E_PORT'] ?? '4179';
const BASE = process.env['CANTRE_E2E_BASE'] ?? '/';
const SITE = `http://127.0.0.1:${PORT}${BASE}`;

// The iPhone 13 descriptor names WebKit as its browser; keep everything else, run it on Chromium.
const iPhone13 = { ...devices['iPhone 13'], defaultBrowserType: 'chromium' as const };

/** Installing and updating the app does not depend on the screen, so one project runs these. */
const ONCE = /(release|site)\.spec\.ts/;

/**
 * The files that also run on Safari's engine. The other five stay with Chromium: they hold back or
 * replace many requests, control the service worker or need Chromium's own touch tools.
 */
const SAFARI = /(railhud|flows|gps|focus|layout|a11y|mapfiles)\.spec\.ts/;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  forbidOnly: process.env['CI'] !== undefined,
  retries: 0,
  // Two workers on the CI runner (small); on a developer machine Playwright picks the count.
  ...(process.env['CI'] === undefined ? {} : { workers: 2 }),
  reporter: [['list']],
  // The slowest test measures the layout in many windows. As an iPhone it took 44 s on GitHub's Linux.
  timeout: 120_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: SITE,
    // Fixes come from context.setGeolocation; the browser never asks the user.
    permissions: ['geolocation'],
    geolocation: { latitude: 52.1, longitude: -106.05, accuracy: 5 },
    serviceWorkers: 'allow',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', testIgnore: ONCE, use: { ...devices['Desktop Chrome'] } },
    { name: 'pixel7', use: { ...devices['Pixel 7'] } },
    { name: 'iphone13', testIgnore: ONCE, use: iPhone13 },
    {
      name: 'safari-core',
      testMatch: SAFARI,
      use: { ...devices['iPhone 13'] },
      // The message comes from the `traffic` fixture in e2e/helpers.ts, which says why. A test that
      // fails for any other reason gets no second try.
      retries: [{ count: 2, condition: /The browser lost the map/ }],
    },
  ],
  webServer: {
    command: 'node e2e/server.mjs',
    url: SITE,
    env: { CANTRE_E2E_PORT: PORT, CANTRE_E2E_BASE: BASE },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
