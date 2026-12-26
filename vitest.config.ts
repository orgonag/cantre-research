import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['packages/*', 'app', 'scripts'],
    coverage: {
      provider: 'v8',
      // The components (app/src/ui, app/src/main.tsx) are excluded. They run only in the browser
      // tests (app/e2e), and those do not measure coverage: no number here shows a component that
      // has no test.
      // The scripts are excluded too. Their tests start separate processes, as the workflows do,
      // and check-docs.mjs even runs as a copy, so a percentage would cost time and be wrong for
      // one of them. Instead there is a test for each kind of fault that a script must refuse.
      include: ['packages/*/src/**/*.ts', 'app/src/logic/**/*.ts', 'app/src/i18n/**/*.ts'],
      thresholds: {
        // Per-glob gates only, no global one (ruling P16): package code keeps 95 / 90 / 100, app logic 90 / 85 / 95.
        'packages/*/src/**': { lines: 95, branches: 90, functions: 100 },
        'app/src/{logic,i18n}/**': { lines: 90, branches: 85, functions: 95 },
      },
    },
  },
});
